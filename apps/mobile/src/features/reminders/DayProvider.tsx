import { useEffect, useSyncExternalStore, type PropsWithChildren } from 'react';
import { useAuth } from '@/features/auth/AuthProvider';
import { isAccessDenied } from '@/features/auth/errorMessage';
import { useItinerary } from '@/features/itinerary/queries';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useTripClock } from '@/features/trips/queries';
import { useAppLocale } from '@/i18n/useMessages';
import { localDate } from '@/i18n/format';
import { useOnline } from '@/providers/useOnline';
import { selectedToday, type Choice, type DayController } from './controller';
import { dayController } from './device';
import { DayContext } from './DayLink';
import { deviceZone, upcoming } from './plan';

export function DayProvider({ children }: PropsWithChildren) {
  return (
    <DayContext.Provider value={dayController}>
      {dayController && <ObserveDay controller={dayController} />}
      {children}
    </DayContext.Provider>
  );
}

function ObserveDay({ controller }: { controller: DayController }) {
  const { manager, status, user } = useAuth();
  const { catalog } = useDraftCatalog();
  const { selection } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );
  const now = useTripClock();
  const day = localDate(now);
  const zone = deviceZone();
  const accountId = user?.id;
  const environment = manager.api.environment;
  const ready = status !== 'loading';
  const visible = selectedToday(
    selection,
    accountId ? { accountId, environment } : null,
    day,
    zone,
    (owner, tripId) => catalog.isVisible(owner, tripId)
  );
  useEffect(() => {
    if (ready)
      void controller
        .restore(accountId ? { accountId, environment } : null, day, zone)
        .catch(() => {});
  }, [ready, controller, environment, accountId, day, zone]);
  useEffect(() => {
    if (ready && selection && !visible) void controller.clear().catch(() => {});
  }, [controller, ready, visible, selection]);
  return visible && status === 'signedIn' ? (
    <FollowTrip key={selection.tripId} controller={controller} selection={selection} now={now} />
  ) : null;
}

function FollowTrip({
  controller,
  selection,
  now,
}: {
  controller: DayController;
  selection: Choice;
  now: Date;
}) {
  const { manager } = useAuth();
  const { catalog } = useDraftCatalog();
  const locale = useAppLocale();
  const online = useOnline();
  const { data, isError, error, isFetching, isFetchedAfterMount } = useItinerary(selection.tripId, {
    enabled: online,
    refreshOnMount: true,
    follow: true,
  });
  useEffect(() => {
    if (controller.getSnapshot().selection !== selection) return;
    if (isAccessDenied(error)) {
      void controller.clear().catch(() => {});
      return;
    }
    if (
      !online ||
      isError ||
      isFetching ||
      !isFetchedAfterMount ||
      data?.tripId !== selection.tripId
    )
      return;
    const { entries } = upcoming(data, now, selection.lead);
    const liveUntil = selection.liveUntil === entries[0]?.start ? selection.liveUntil : null;
    if (!entries.length || (!selection.widget && !liveUntil && selection.lead === null)) {
      void controller.clear().catch(() => {});
      return;
    }
    const revision = manager.getSignInVersion();
    const current = () =>
      manager.getSignInVersion() === revision &&
      manager.getSnapshot().user?.id === selection.accountId &&
      catalog.isVisible(selection, selection.tripId) &&
      localDate() === selection.day &&
      deviceZone() === selection.zone;
    void controller
      .apply(selection, { locale, widget: selection.widget, liveUntil, entries }, false, current)
      .catch(() => {});
  }, [
    controller,
    selection,
    now,
    manager,
    catalog,
    locale,
    data,
    error,
    online,
    isError,
    isFetching,
    isFetchedAfterMount,
  ]);
  return null;
}
