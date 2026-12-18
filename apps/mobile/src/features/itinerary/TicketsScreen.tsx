import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useIsFocused } from 'expo-router';
import { idSchema, sortTickets, type Ticket } from '@travel-budget/contracts';
import { TicketSession, type WalletSnapshot } from '@travel-budget/companion';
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
import { spacing, radius, typography } from '@/theme/tokens';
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
      ticket.time,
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
            when={when(current)}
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
  when,
  state,
  session,
}: {
  ticket: Ticket;
  when: string;
  state: WalletSnapshot;
  session: TicketSession;
}) {
  const { locale, instant } = useDisplayFormat();
  const p = usePalette();
  const t = ticketWalletMessages[locale];
  const [copied, setCopied] = useState<'copy' | 'copied' | 'copyFailed'>('copy');
  const id = ticket.activityId;
  const copy = state.copies.get(id);
  const busy = !!state.busy;
  const code = ticket.confirmationCode;
  return (
    <Card>
      <View
        style={{
          padding: spacing.medium,
          gap: spacing.small,
          backgroundColor: p.ticket,
          borderRadius: radius.card,
        }}
      >
        <Text style={[typography.meta, { color: p.onTicket }]}>{when}</Text>
        <Text style={[typography.section, { color: p.onTicket, fontWeight: 'bold' }]}>
          {ticket.title}
        </Text>
      </View>
      {!!code.trim() && (
        <View style={{ gap: spacing.small }}>
          <Copy>{t.code}</Copy>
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
      {ticket.files.map((file, i) => (
        <Action
          key={file.id}
          variant="secondary"
          icon="ticket"
          disabled={busy}
          label={
            formatIcuMessage(locale, file.contentType === 'application/pdf' ? t.pdf : t.image, {
              index: i + 1,
            }) +
            ' · ' +
            t.full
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
