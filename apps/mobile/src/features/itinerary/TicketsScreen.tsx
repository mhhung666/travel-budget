import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useIsFocused } from 'expo-router';
import { idSchema, sortTickets, ticketListTime, type Ticket } from '@travel-budget/contracts';
import { ticketCodeKey, TicketSession, type WalletSnapshot } from '@travel-budget/companion';
import { deviceTickets } from '@/storage/tickets';
import { ticketSource } from '@/api/ticketSource';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { EntryGroup } from '@/components/EntryGroup';
import { PageHeader } from '@/components/screen';
import { goBack } from '@/components/navigation';
import { Text } from '@/components/Text';
import { Action, Card, Page, Copy, Notice, usePalette } from '@/components/ui';
import { useOnline } from '@/providers/useOnline';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { localDate } from '@/i18n/format';
import { ticketWalletMessages } from '@/i18n/ticketWalletMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { ticketDetailsMessages } from '@/i18n/ticketDetailsMessages';
import { TicketSummary } from './TicketSummary';
import { spacing, sizing, typography } from '@/theme/tokens';
import { TicketPreview } from './TicketPreview';

export function TicketsScreen({ tripId, initial }: { tripId: string; initial?: string }) {
  const { status, user, manager } = useAuth();
  const { catalog } = useDraftCatalog();
  const { locale } = useDisplayFormat();
  const t = ticketWalletMessages[locale];
  const scope = user ? { accountId: user.id, environment: manager.api.environment } : null;
  const back = () =>
    goBack(status === 'local' ? '/drafts' : { pathname: '/trips/[id]', params: { id: tripId } });
  return (
    <Page>
      <PageHeader title={t.title} backLabel={t.close} onBack={back} />
      {scope &&
      ['local', 'signedIn'].includes(status) &&
      idSchema.safeParse(tripId).success &&
      catalog.isVisible(scope, tripId) ? (
        <Wallet
          key={JSON.stringify([scope, tripId, status])}
          tripId={tripId}
          account={scope.accountId}
          initial={initial}
          live={status === 'signedIn'}
        />
      ) : (
        <Notice tone="danger">{t.notAllowed}</Notice>
      )}
    </Page>
  );
}
function Wallet({
  tripId,
  account,
  initial,
  live,
}: {
  tripId: string;
  account: string;
  initial?: string;
  live: boolean;
}) {
  const { manager } = useAuth();
  const { catalog } = useDraftCatalog();
  const { locale } = useDisplayFormat();
  const t = ticketWalletMessages[locale];
  const online = useOnline() && live;
  const focus = useIsFocused();
  const [session] = useState(
    () =>
      new TicketSession(
        ticketSource(manager, account, tripId, catalog),
        deviceTickets({ accountId: account, environment: manager.api.environment }, tripId)
      )
  );
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const [selected, select] = useState(initial);
  useEffect(() => {
    if (!focus) return;
    const refresh = (status: typeof AppState.currentState) =>
      status === 'active' ? void session.refresh(online) : session.close();
    refresh(AppState.currentState);
    const listener = AppState.addEventListener('change', refresh);
    return () => {
      listener.remove();
      session.close();
    };
  }, [session, focus, online]);
  useEffect(() => {
    if (!focus || !state.copies.size) return;
    const until = Math.min(...[...state.copies.values()].map((copy) => copy.expires));
    const timer = setTimeout(() => void session.refresh(online), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [state.copies, session, online, focus]);
  if (!focus) return null;
  if (state.status === 'loading') return <Notice role="status">{t.loading}</Notice>;
  if (state.status === 'denied') return <Notice tone="danger">{t.notAllowed}</Notice>;
  if (state.status === 'failed')
    return (
      <>
        <Notice tone="danger">{t.failed}</Notice>
        <Action label={t.retry} onPress={() => void session.refresh(online)} />
      </>
    );
  const today = localDate(new Date());
  const rows = sortTickets(state.items, today);
  const current = rows.find((item) => item.activityId === selected);
  const offline = state.status === 'offline';
  const when = (ticket: Ticket) =>
    [
      ticket.date === today
        ? t.today
        : (ticket.date ?? formatIcuMessage(locale, t.day, { day: ticket.dayNumber })),
      ticketListTime(ticket),
      ticket.ticketDetails && ticketDetailsMessages[locale][ticket.ticketDetails.kind],
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      {offline && <Notice tone="warning">{t.offline}</Notice>}
      {state.issue && <Notice tone="danger">{t[state.issue]}</Notice>}
      {current ? (
        <>
          <Action
            variant="ghost"
            label={t.back}
            testID="wallet-all"
            disabled={!!state.busy}
            onPress={() => select(undefined)}
          />
          <Booking
            key={current.activityId}
            ticket={current}
            tripId={tripId}
            dayLabel={current.date ?? formatIcuMessage(locale, t.day, { day: current.dayNumber })}
            state={state}
            session={session}
          />
        </>
      ) : rows.length ? (
        <>
          <Copy>{t.desc}</Copy>
          <EntryGroup
            entries={rows.map((row) => ({
              label: row.title,
              detail: when(row) + (state.copies.has(row.activityId) ? ' ✓' : ''),
              testID: 'booking-' + row.activityId,
              onPress: () => select(row.activityId),
            }))}
          />
        </>
      ) : (
        <Copy>{offline ? t.noCopies : t.empty}</Copy>
      )}
      {offline && live && online && (
        <Action label={t.retry} onPress={() => void session.refresh(true)} />
      )}
    </>
  );
}

function Booking({
  ticket,
  dayLabel,
  tripId,
  state,
  session,
}: {
  ticket: Ticket;
  dayLabel: string;
  tripId: string;
  state: WalletSnapshot;
  session: TicketSession;
}) {
  const { locale, instant } = useDisplayFormat();
  const p = usePalette();
  const t = ticketWalletMessages[locale];
  const [copied, setCopied] = useState<'copy' | 'copied' | 'copyFailed'>('copy');
  const d = ticketDetailsMessages[locale];
  const [filesOpen, setFilesOpen] = useState(false);
  const id = ticket.activityId;
  const copy = state.copies.get(id);
  const busy = !!state.busy;
  const code = ticket.confirmationCode;
  return (
    <Card>
      <TicketSummary
        ticket={ticket}
        dayLabel={dayLabel}
        tripId={tripId}
        canSuggest={state.canSuggest}
      />
      <View
        style={{ borderTopWidth: sizing.border, borderColor: p.border, borderStyle: 'dashed' }}
      />
      {!!code.trim() && (
        <View style={{ gap: spacing.small }}>
          <Copy>{t[ticketCodeKey(ticket)]}</Copy>
          <Text
            selectable
            testID="booking-code"
            style={[
              typography.page,
              { color: p.text, fontWeight: 'bold', fontVariant: ['tabular-nums'] },
            ]}
          >
            {code}
          </Text>
          <Action
            label={t[copied]}
            testID="copy-booking"
            variant="ghost"
            onPress={async () => {
              try {
                setCopied((await Clipboard.setStringAsync(code)) ? 'copied' : 'copyFailed');
              } catch {
                setCopied('copyFailed');
              }
            }}
          />
        </View>
      )}
      {ticket.files.length === 1 ? (
        <Action
          variant="secondary"
          icon="ticket"
          disabled={busy}
          label={d.show}
          onPress={() => void session.preview(id, ticket.files[0].id)}
          testID="ticket-file-0"
        />
      ) : (
        ticket.files.length > 1 && (
          <Action
            variant="secondary"
            icon="ticket"
            disabled={busy}
            label={d.show + ' · ' + ticket.files.length}
            onPress={() => setFilesOpen(!filesOpen)}
            expanded={filesOpen}
            testID="ticket-files"
          />
        )
      )}
      {filesOpen &&
        ticket.files.length > 1 &&
        ticket.files.map((file, i) => (
          <Action
            key={file.id}
            variant="secondary"
            icon="ticket"
            disabled={busy}
            label={
              formatIcuMessage(locale, t.voucher, { index: i + 1 }) +
              ' · ' +
              file.contentType.split('/')[1].toUpperCase()
            }
            onPress={() => void session.preview(id, file.id)}
            testID={'ticket-file-' + i}
          />
        ))}
      {busy && <Notice role="status">{t.working}</Notice>}
      <Copy>
        {copy ? formatIcuMessage(locale, t.until, { date: instant(copy.expires) }) : t.privacy}
      </Copy>
      <Action
        label={copy ? t.remove : t.save}
        variant={copy ? 'secondary' : 'primary'}
        disabled={busy}
        testID={copy ? 'remove-ticket' : 'save-ticket'}
        onPress={() => void (copy ? session.forget(id) : session.save(id))}
      />
      {state.preview && (
        <TicketPreview data={state.preview} title={ticket.title} close={session.hide} />
      )}
    </Card>
  );
}
