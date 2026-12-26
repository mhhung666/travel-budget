'use client';
import { QueryReadDialog } from '@/components/common/QueryReadDialog';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarRange, Loader2, Plus, ReceiptText } from 'lucide-react';
import type { Trip, TripShell, TripWithMembers } from '@/types';
import { decideQuickAddTrip, QUICK_ADD_LAST_TRIP_KEY } from '@/lib/quickAdd';
import { ongoingDayNumber } from '@/lib/tripStatus';
import { useTrips, tripKeys } from '@/hooks/queries';
import { useTripSpace } from '@/hooks/useTripSpace';
import { trackProductEvent } from '@/lib/productEvents';

import { ResponsiveFormSheet } from '@/components/common';
import { CreateTripDialog, ExpenseFormSheet } from '@/components/trips/DeferredDialogs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { QueryFeedback } from '@/components/common/QueryFeedback';

interface GlobalQuickAddFlowProps {
  open: boolean;
  preferredTripId: string | null;
  /** 開啟時所在的旅行（/trips/[id]/*），有值就直接記到這趟。 */
  currentTripId?: string | null;
  onClose: () => void;
}

function rememberTrip(trip: Pick<Trip, 'id'>) {
  try {
    localStorage.setItem(QUICK_ADD_LAST_TRIP_KEY, trip.id);
  } catch {
    // Storage may be unavailable in private browsing; ranking still works without it.
  }
}

function TripPicker({
  open,
  trips,
  onSelect,
  onClose,
}: {
  open: boolean;
  trips: TripWithMembers[];
  onSelect: (trip: TripWithMembers) => void;
  onClose: () => void;
}) {
  const t = useTranslations('quickAdd');
  const tTrips = useTranslations('trips');
  const locale = useLocale();
  const intlLocale =
    locale === 'zh' ? 'zh-TW' : locale === 'jp' ? 'ja-JP' : locale === 'zh-CN' ? 'zh-CN' : 'en-US';

  return (
    <ResponsiveFormSheet
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && onClose()}
      title={t('pickTrip')}
      description={t('pickTripDescription')}
      desktopClassName="sm:max-w-[480px]"
    >
      <div className="space-y-2">
        <p className="mb-4 text-sm text-muted-foreground">{t('pickTripDescription')}</p>
        {trips.map((trip) => {
          const day = ongoingDayNumber(trip.start_date, trip.end_date);
          const dateLabel = [trip.start_date, trip.end_date]
            .filter(Boolean)
            .map((date) => new Date(date as string).toLocaleDateString(intlLocale))
            .join(' – ');

          return (
            <button
              key={trip.id}
              type="button"
              onClick={() => onSelect(trip)}
              className="flex min-h-16 w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <ReceiptText className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium">{trip.name}</span>
                  {day !== null && (
                    <Badge className="shrink-0">
                      {tTrips('ongoingBadge', {
                        day,
                      })}
                    </Badge>
                  )}
                </span>
                {dateLabel && (
                  <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <CalendarRange className="h-3.5 w-3.5" aria-hidden />
                    {dateLabel}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </ResponsiveFormSheet>
  );
}

function QuickAddLoading({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('quickAdd');
  return (
    <ResponsiveFormSheet
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && onClose()}
      title={t('title')}
      description={t('loading')}
      desktopClassName="sm:max-w-[480px]"
    >
      <div className="space-y-3" aria-live="polite">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {t('loading')}
        </div>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </ResponsiveFormSheet>
  );
}

/** 指定旅行的新增支出表單（也供旅行列表卡片的「記支出」直接開啟）。 */
export function GlobalExpenseForm({
  tripId,
  initialActivity,
  open,
  onClose,
  path,
  onSwitchTrip,
}: {
  tripId: string;
  open: boolean;
  onClose: () => void;
  initialActivity?: import('@travel-budget/contracts').ActivityExpenseDefaults;
  path: 'direct' | 'picker' | 'created';
  onSwitchTrip?: () => void;
}) {
  const {
    trip,
    shellQuery,
    members,
    currentUser,
    isMember,
    formQuery,
    formReady,
    optionsPreparation,
    itineraryDays,
    existingTags,
    handleAddExpense,
  } = useTripSpace(tripId, open);

  const authorized = isMember && trip?.ledger && !shellQuery.isError;
  // An unsuccessful first read still has no trip. Keep the same unsaved
  // amount field through retry. A resolved public or missing trip is blocked.
  if (trip !== undefined && !authorized) {
    return <QueryReadDialog query={formQuery} onClose={onClose} />;
  }

  // An early tap can precede the roster. Keep unconfirmed fields in memory
  // until membership and the ledger currency are known.
  return (
    <ExpenseFormSheet
      key={tripId}
      personalBudget={
        authorized ? { total: trip.budget?.total ?? null, spent: trip.total_spent } : undefined
      }
      baseCurrency={trip?.ledger?.baseCurrency}
      mode="add"
      initialActivity={initialActivity}
      tripId={tripId}
      open={open}
      preparation={authorized && formReady ? undefined : formQuery}
      optionsPreparation={optionsPreparation}
      onClose={onClose}
      onSubmit={async (data) => {
        const submission = await handleAddExpense(data);
        trackProductEvent('quick_add_flow', { stage: 'expense_submitted', path });
        return submission;
      }}
      members={authorized ? members : []}
      currentUser={authorized ? currentUser : null}
      itineraryDays={itineraryDays}
      existingTags={existingTags}
      currencySettings={trip?.currency_settings}
      defaultsTripId={trip?.id}
      tripName={trip?.name}
      onSwitchTrip={onSwitchTrip}
    />
  );
}

export function GlobalQuickAddFlow({
  open,
  preferredTripId,
  currentTripId = null,
  onClose,
}: GlobalQuickAddFlowProps) {
  const t = useTranslations('quickAdd');
  const tTrips = useTranslations('trips');
  const queryClient = useQueryClient();
  // Snapshot the open trip once. A list refresh must not interrupt input or
  // switch ledgers under the user's hands. The form rechecks the live shell.
  const [activeTrip] = useState(() => {
    if (!currentTripId) return null;
    const state = queryClient.getQueryState<TripShell>(tripKeys.shell(currentTripId));
    if (state?.status === 'pending' && state.fetchStatus === 'fetching') return currentTripId;
    return state?.status === 'success' && state.data?.role ? currentTripId : null;
  });
  const tripsQuery = useTrips(open);
  const { data: trips = [] } = tripsQuery;
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<'picker' | 'created'>('picker');
  const [createOpen, setCreateOpen] = useState(false);
  // 使用者在表單中按「切換旅行」後，即使規則會直接開表單也改顯示 picker。
  const [forcePicker, setForcePicker] = useState(false);
  const measuredStage = useRef<string | null>(null);

  const decision = useMemo(
    () => decideQuickAddTrip(trips, new Date(), preferredTripId, currentTripId),
    [trips, preferredTripId, currentTripId]
  );
  // The last disk snapshot may predate the trip just opened. Never suggest
  // creating it again or recording in a different ledger during that refresh.
  const missingCurrent =
    !!currentTripId &&
    !trips.some((trip) => trip.id === currentTripId || trip.hash_code === currentTripId);
  const needsTrips = decision.kind === 'none' || missingCurrent;
  const useActiveTrip = !!activeTrip && !forcePicker;
  const isLoading =
    !useActiveTrip &&
    (tripsQuery.isLoading || (!createOpen && needsTrips && tripsQuery.isFetching));
  const unavailable = !useActiveTrip && (tripsQuery.isError || (tripsQuery.isPaused && needsTrips));

  const closeFlow = () => {
    setSelectedTripId(null);
    setSelectedPath('picker');
    setCreateOpen(false);
    setForcePicker(false);
    onClose();
  };

  // A newly created trip still uses its ID in the URL. The optimistic row
  // and summary must target exactly the keys observed by that screen.
  const expenseRoute = (trip: Pick<Trip, 'id'> & Partial<Pick<Trip, 'hash_code'>>) =>
    trip.id === currentTripId ? trip.id : (trip.hash_code ?? trip.id);

  const selectTrip = (
    trip: Pick<Trip, 'id'> & Partial<Pick<Trip, 'hash_code'>>,
    path: 'picker' | 'created' = 'picker'
  ) => {
    rememberTrip(trip);
    setSelectedPath(path);
    setSelectedTripId(expenseRoute(trip));
    setForcePicker(false);
  };

  // 只有一趟可選時沒有切換的意義；新建旅行後也保留切換，方便改記到既有旅行。
  const canSwitchTrip = decision.trips.length > 1;
  const switchTrip = () => {
    setSelectedTripId(null);
    setForcePicker(true);
  };

  const stage = !open
    ? null
    : selectedTripId
      ? `form_opened:${selectedPath}`
      : isLoading || unavailable
        ? null
        : forcePicker && canSwitchTrip
          ? 'picker_shown:picker'
          : useActiveTrip || decision.kind === 'direct'
            ? 'form_opened:direct'
            : decision.kind === 'pick'
              ? 'picker_shown:picker'
              : 'trip_creation_shown:created';

  useEffect(() => {
    if (!stage) {
      if (!open) measuredStage.current = null;
      return;
    }
    if (measuredStage.current === stage) return;
    measuredStage.current = stage;
    const [eventStage, path] = stage.split(':') as [
      'picker_shown' | 'trip_creation_shown' | 'form_opened',
      'direct' | 'picker' | 'created',
    ];
    trackProductEvent('quick_add_flow', { stage: eventStage, path });
  }, [open, stage]);

  if (!open) return null;

  if (selectedTripId) {
    return (
      <GlobalExpenseForm
        tripId={selectedTripId}
        open
        onClose={closeFlow}
        path={selectedPath}
        onSwitchTrip={canSwitchTrip ? switchTrip : undefined}
      />
    );
  }

  if (isLoading) {
    return <QuickAddLoading open onClose={closeFlow} />;
  }

  if (unavailable) {
    return (
      <ResponsiveFormSheet
        open
        onOpenChange={(nextOpen) => !nextOpen && closeFlow()}
        title={t('title')}
        description={t('pickTripDescription')}
      >
        <QueryFeedback
          hasData={false}
          isError={tripsQuery.isError}
          isFetching={tripsQuery.isFetching}
          isPaused={tripsQuery.isPaused}
          onRetry={() => void tripsQuery.refetch()}
        />
      </ResponsiveFormSheet>
    );
  }

  const directTripId = useActiveTrip
    ? activeTrip
    : decision.kind === 'direct'
      ? expenseRoute(decision.trip)
      : null;
  if (directTripId && !(forcePicker && canSwitchTrip)) {
    return (
      <GlobalExpenseForm
        tripId={directTripId}
        open
        onClose={closeFlow}
        path="direct"
        onSwitchTrip={canSwitchTrip ? switchTrip : undefined}
      />
    );
  }

  if (decision.kind !== 'none') {
    return <TripPicker open trips={decision.trips} onSelect={selectTrip} onClose={closeFlow} />;
  }

  return (
    <>
      <ResponsiveFormSheet
        open={!createOpen}
        onOpenChange={(nextOpen) => !nextOpen && closeFlow()}
        title={t('noTripsTitle')}
        description={t('noTripsDescription')}
        desktopClassName="sm:max-w-[480px]"
      >
        <div className="flex flex-col items-center py-6 text-center">
          <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ReceiptText className="h-7 w-7" aria-hidden />
          </span>
          <p className="max-w-sm text-sm text-muted-foreground">{t('noTripsDescription')}</p>
          <Button onClick={() => setCreateOpen(true)} className="mt-6 gap-2">
            <Plus className="h-4 w-4" aria-hidden />
            {tTrips('createTrip')}
          </Button>
        </div>
      </ResponsiveFormSheet>
      <CreateTripDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSuccess={(trip) => {
          void queryClient.invalidateQueries({ queryKey: tripKeys.list });
          selectTrip(trip, 'created');
        }}
      />
    </>
  );
}
