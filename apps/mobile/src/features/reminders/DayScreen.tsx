import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform, View } from 'react-native';
import { Action, Card, Chip, Copy, Notice, Section } from '@/components/ui';
import { FormPage } from '@/components/screen';
import { goBack } from '@/components/navigation';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { useItinerary } from '@/features/itinerary/queries';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useTripClock } from '@/features/trips/queries';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { localDate } from '@/i18n/format';
import { formatIcuMessage } from '@/i18n/icu';
import { dayReminderMessages } from '@/i18n/dayReminderMessages';
import { useOnline } from '@/providers/useOnline';
import { spacing } from '@/theme/tokens';
import { DayContext } from './DayLink';
import { belongs, type Capabilities, type Choice, type DayController } from './controller';
import { canCountDown, clockText, deviceZone, leads, upcoming, type Lead } from './plan';
import { saveForToday } from './save';

export function DayScreen({ tripId }: { tripId?: string }) {
  const controller = useContext(DayContext);
  const t = dayReminderMessages[useAppLocale()];
  const language = useMessages();
  const { status } = useAuth();
  return (
    <FormPage
      title={t.title}
      backLabel={language.backShort}
      onBack={() => goBack(status === 'local' ? '/work' : '/trips')}
    >
      {controller ? (
        <Current controller={controller} tripId={tripId} />
      ) : (
        <Notice>{t.unavailable}</Notice>
      )}
    </FormPage>
  );
}

function Current({ controller, tripId }: { controller: DayController; tripId?: string }) {
  const { manager, user } = useAuth();
  const { ready, selection } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );
  const language = useMessages();
  if (!ready || !user) return <Copy>{language.loading}</Copy>;
  const owner = { environment: manager.api.environment, accountId: user.id };
  const choice = selection && belongs(selection, owner) ? selection : null;
  const id = tripId ?? choice?.tripId;
  return (
    <Settings
      key={manager.getSignInVersion() + '-' + tripId}
      controller={controller}
      tripId={id}
      choice={choice}
    />
  );
}

type Feedback = 'permission' | 'failure' | 'changed' | 'noAlert' | 'enabled' | 'disabled';
function Settings({
  controller,
  tripId,
  choice,
}: {
  controller: DayController;
  tripId?: string;
  choice: Choice | null;
}) {
  const now = useTripClock();
  const { manager, status, user } = useAuth();
  const locale = useAppLocale();
  const t = dayReminderMessages[locale];
  const language = useMessages();
  const { catalog } = useDraftCatalog();
  const online = useOnline() && status === 'signedIn';
  const query = useItinerary(tripId ?? '', { enabled: !!tripId && online, refreshOnMount: true });
  const active = choice?.tripId === tripId ? choice : null;
  const [widget, setWidget] = useState(active?.widget ?? false);
  const [lead, setLead] = useState<Lead>(active?.lead ?? null);
  // A dismissed Live Activity must not be restarted by saving another preference.
  const [live, setLive] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const refreshId = useRef(0);
  const refresh = useCallback(() => {
    const id = ++refreshId.current;
    void controller.device
      .journeyCapabilities()
      .then((value) => {
        if (mounted.current && refreshId.current === id) setCaps(value);
      })
      .catch(() => {
        if (mounted.current && refreshId.current === id) setFeedback('failure');
      });
  }, [controller]);
  useEffect(() => {
    mounted.current = true;
    refresh();
    const sub = AppState.addEventListener('change', (value) => {
      if (value === 'active') {
        if (!pending.current) setFeedback(null);
        refresh();
      }
    });
    return () => {
      mounted.current = false;
      sub.remove();
    };
  }, [refresh]);
  const owner = user && { accountId: user.id, environment: manager.api.environment };
  const denied =
    !!tripId && (!owner || !catalog.isVisible(owner, tripId) || isAccessDenied(query.error));
  const data =
    online && !denied && !query.isError && query.data?.tripId === tripId ? query.data : undefined;
  const preview = data ? upcoming(data, now, lead) : null;
  const entries = preview?.entries ?? [];
  const first = entries[0];
  const alerts = entries
    .flatMap((item) => (item.alert === null ? [] : [item.alert]))
    .sort((a, b) => a - b);
  const countdown = canCountDown(first, now) && caps?.live;
  const liveStart = live === undefined ? (caps?.running ? active?.liveUntil : null) : live;
  const liveSelected = !!countdown && liveStart === first?.start;
  const showWidget = widget && !!caps?.widget;
  const eligible =
    !!first &&
    !!caps &&
    (showWidget || liveSelected || lead !== null) &&
    (lead === null || alerts.length > 0);
  const permissionOff =
    feedback === 'permission' ||
    (active &&
      lead !== null &&
      active.lead !== null &&
      caps?.alerts === false &&
      feedback !== 'enabled');
  const apply = async (clear: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      if (clear) {
        await controller.clear();
        setLead(null);
        setWidget(false);
        setLive(null);
        setFeedback('disabled');
        return;
      }
      if (!eligible || !online || !owner || !tripId) return;
      const revision = manager.getSignInVersion();
      const check = catalog.captureAccess(owner);
      const result = await saveForToday({
        controller,
        locale,
        preview: entries,
        selection: {
          ...owner,
          tripId,
          widget: showWidget,
          lead,
          liveUntil: liveSelected ? first.start : null,
          day: localDate(now),
          zone: deviceZone(),
        },
        current: () => {
          try {
            check(tripId);
          } catch {
            return false;
          }
          return (
            mounted.current &&
            manager.getSignInVersion() === revision &&
            manager.getSnapshot().status === 'signedIn' &&
            manager.getSnapshot().user?.id === owner.accountId &&
            catalog.isVisible(owner, tripId)
          );
        },
        read: async () => {
          const result = await query.refresh();
          if (!result || result.isError || result.isPaused) return;
          return result.data;
        },
      });
      if (mounted.current) {
        if (result === 'enabled') setLive(undefined);
        setFeedback(result);
      }
    } catch {
      if (mounted.current) setFeedback('failure');
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
        refresh();
      }
    }
  };
  const changed = () => setFeedback(null);
  const failed = controller.getSnapshot().failed || feedback === 'failure';
  return (
    <>
      <Copy>{Platform.OS === 'ios' ? t.scope : t.scopeAndroid}</Copy>
      {choice && !active && <Notice tone="warning">{t.replace}</Notice>}
      {!tripId ? (
        <Notice>{t.choose}</Notice>
      ) : !online ? (
        <Notice tone="warning">{language.offline}</Notice>
      ) : denied ? (
        <Notice tone="danger">{language.notFound}</Notice>
      ) : query.isError ? (
        <>
          <Notice tone="danger">{errorMessage(query.error, language)}</Notice>
          <Action variant="secondary" label={language.retry} onPress={() => void query.refresh()} />
        </>
      ) : !preview ? (
        <Copy>{language.loading}</Copy>
      ) : !first ? (
        <Notice>{t.empty}</Notice>
      ) : (
        <>
          <Card>
            <Section title={formatIcuMessage(locale, t.next, { time: clockText(first.start) })}>
              {first.departure !== null && (
                <Copy>
                  {formatIcuMessage(locale, t.depart, { time: clockText(first.departure) })}
                </Copy>
              )}
              {caps?.widget && (
                <Chip
                  testID="day-widget"
                  label={t.widget}
                  role="checkbox"
                  selected={widget}
                  disabled={busy}
                  onPress={() => {
                    changed();
                    setWidget(!widget);
                  }}
                />
              )}
              {showWidget && <Copy>{t.widgetTip}</Copy>}
              {Platform.OS === 'ios' && caps?.live && (
                <>
                  <Chip
                    testID="day-live"
                    label={t.live}
                    role="checkbox"
                    selected={liveSelected}
                    disabled={busy || !countdown}
                    onPress={() => {
                      changed();
                      setLive(liveSelected ? null : first.start);
                    }}
                  />
                  <Copy>{t.liveTip}</Copy>
                </>
              )}
            </Section>
          </Card>
          <Card>
            <Section title={t.notifications}>
              <Copy>{t.rules}</Copy>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
                {[null, ...leads].map((value) => (
                  <Chip
                    key={value ?? 'off'}
                    testID={'day-lead-' + (value ?? 'off')}
                    label={
                      value === null ? t.off : formatIcuMessage(locale, t.minutes, { n: value })
                    }
                    selected={lead === value}
                    disabled={busy}
                    onPress={() => {
                      changed();
                      setLead(value);
                    }}
                  />
                ))}
              </View>
              {lead !== null &&
                (alerts.length ? (
                  <Notice>
                    {formatIcuMessage(locale, t.preview, {
                      time: clockText(alerts[0]),
                      n: alerts.length,
                    })}
                  </Notice>
                ) : (
                  <Notice tone="warning">{t.noAlert}</Notice>
                ))}
            </Section>
          </Card>
          {preview.invalid && <Notice tone="warning">{t.invalid}</Notice>}
          {preview.limited && <Notice>{t.limited}</Notice>}
          <Copy>{t.local}</Copy>
          <Action
            testID="day-save"
            label={t.apply}
            busy={busy}
            disabled={!eligible || query.isFetching}
            onPress={() => void apply(false)}
          />
        </>
      )}
      {feedback && feedback !== 'failure' && (
        <Notice
          testID="day-feedback"
          announce="polite"
          tone={feedback === 'enabled' || feedback === 'disabled' ? 'success' : 'warning'}
        >
          {t[feedback]}
        </Notice>
      )}
      {permissionOff && feedback !== 'permission' && <Notice tone="warning">{t.permission}</Notice>}
      {permissionOff && (
        <Action
          label={t.settings}
          variant="secondary"
          onPress={() => void Linking.openSettings().catch(() => setFeedback('failure'))}
        />
      )}
      {failed && <Notice tone="danger">{t.failure}</Notice>}
      {(choice || failed) && (
        <Action
          testID="day-clear"
          label={t.disable}
          variant="secondary"
          disabled={busy}
          onPress={() => void apply(true)}
        />
      )}
    </>
  );
}
