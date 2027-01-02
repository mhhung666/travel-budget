'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, UserPlus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { useTrips, useTripArchiveMutations, tripKeys } from '@/hooks/queries';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { startTripLanding } from '@/hooks/queries/useLandingRead';
import { useQuickExpenseIntent } from '@/hooks/queries/tripFormReads';
import { useTripShareEstimates } from '@/hooks/queries/useTripShareEstimates';
import {
  CreateTripDialog,
  JoinTripDialog,
  TripExpenseQuickAdd,
} from '@/components/trips/DeferredDialogs';
import type { ActivityExpenseDefaults } from '@travel-budget/contracts';
import { JourneySpotlight, selectSpotlight } from '@/components/trips/JourneySpotlight';
import TripList from '@/components/trips/TripList';
import { TripListControls } from '@/components/trips/TripListControls';
import { defaultTripView, matchesTripView } from '@/lib/tripListOrder';
import EmptyTripsState from '@/components/trips/EmptyTripsState';
import { TripsPageSkeleton } from '@/components/skeletons';
import { QueryFeedback } from '@/components/common/QueryFeedback';

import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import type { TripWithMembers } from '@/types';
import { queryAccessChanged } from '@/lib/actionQuery';
import { useLocalMinute } from '@/hooks/useLocalMinute';
import { needsInitialPlaceholder } from '@/lib/queryReadState';
import { useHydrated } from '@/hooks/usePageLoading';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';

const tripTabClass =
  'min-h-12 min-w-0 whitespace-normal [overflow-wrap:anywhere] rounded-none border-b-2 border-transparent px-[min(1rem,2vw)] sm:px-4 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-bold data-[state=active]:text-primary data-[state=active]:shadow-none';

function TripListClock({ now }: { now: Date }) {
  const locale = useLocale();
  return (
    <time
      className="min-w-0 grow whitespace-normal text-sm font-medium tabular-nums text-muted-foreground md:hidden"
      dateTime={now.toISOString()}
    >
      {now.toLocaleDateString(locale === 'jp' ? 'ja' : locale, {
        month: 'numeric',
        day: 'numeric',
        weekday: 'short',
      })}{' '}
      <span className="inline-block text-foreground">{now.toTimeString().slice(0, 5)}</span>
    </time>
  );
}

export default function TripsPage() {
  const now = useLocalMinute();
  const router = useRouter();
  const t = useTranslations('trips');
  const tMember = useTranslations('member');
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const expectedAccount = useExpectedAccount();
  const prepareQuickExpense = useQuickExpenseIntent();

  const online = useOnlineStatus();
  const [tab, setTab] = useState('active');
  const activeView = useState(defaultTripView);
  const archiveView = useState(defaultTripView);
  const [view, setView] = tab === 'active' ? activeView : archiveView;
  const [archiveTarget, setArchiveTarget] = useState<TripWithMembers | null>(null);
  const [archiveError, setArchiveError] = useState(false);
  const [archiveSending, setArchiveSending] = useState(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const activeTab = useRef<HTMLButtonElement>(null);
  const archivedTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const tripsQuery = useTrips(true, { refreshOnFocus: true });
  const { data: trips = [] } = tripsQuery;
  const hydrated = useHydrated();
  const { archive, unarchive } = useTripArchiveMutations();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [quickExpenseTrip, setQuickExpenseTrip] = useState<{
    code: string;
    activity?: ActivityExpenseDefaults;
  } | null>(null);
  const openQuickExpense = (trip: TripWithMembers, activity?: ActivityExpenseDefaults) =>
    setQuickExpenseTrip({ code: trip.hash_code, activity });

  const { activeTrips, archivedTrips } = useMemo(
    () => ({
      activeTrips: trips.filter((trip) => trip.archived_at == null),
      archivedTrips: trips.filter((trip) => trip.archived_at != null),
    }),
    [trips]
  );

  const visible = useMemo(
    () => matchesTripView(tab === 'active' ? activeTrips : archivedTrips, view, now),
    [activeTrips, archivedTrips, tab, view, now]
  );

  const denied = queryAccessChanged(tripsQuery);
  const estimates = useTripShareEstimates(
    denied ? [] : tab === 'archived' ? archivedTrips : activeTrips,
    tripsQuery.dataUpdatedAt
  );
  const selectedTrip =
    denied || !archiveTarget
      ? undefined
      : trips.find(
          (trip) => trip.id === archiveTarget.id && trip.archived_at === archiveTarget.archived_at
        );
  // Clear a vanished target immediately; it must not reopen if a later refresh brings it back.
  if (archiveTarget && !selectedTrip) setArchiveTarget(null);
  const requestArchive = (trip: TripWithMembers) => {
    if (!online || sending.current) return;
    setArchiveError(false);
    setArchiveTarget(trip);
  };
  const toggleArchive = async () => {
    if (!selectedTrip || sending.current || !online || !navigator.onLine) return;
    const current = queryClient
      .getQueryData<TripWithMembers[]>(tripKeys.list)
      ?.find((trip) => trip.id === selectedTrip.id);
    if (!current || current.archived_at !== selectedTrip.archived_at) return;
    sending.current = true;
    setArchiveSending(true);
    try {
      const isArchived = selectedTrip.archived_at != null;
      await (isArchived ? unarchive : archive).mutateAsync(selectedTrip.id);
      if (!mounted.current) return;
      toast({
        description: t(isArchived ? 'unarchiveSuccess' : 'archiveSuccess'),
        variant: 'success',
      });
      setArchiveTarget(null);
    } catch {
      if (mounted.current) setArchiveError(true);
    } finally {
      sending.current = false;
      if (mounted.current) setArchiveSending(false);
    }
  };
  const restoreArchiveFocus = () => {
    (tab === 'archived' ? archivedTab.current : activeTab.current)?.focus();
    if (!(tab === 'archived' ? archivedTab.current : activeTab.current)) heading.current?.focus();
  };

  const copyHashCode = async (hashCode: string) => {
    try {
      const by = trips.find((item) => item.hash_code === hashCode)?.invite_by;
      const shareUrl = window.location.origin + ROUTES.JOIN(hashCode, by);
      await navigator.clipboard.writeText(shareUrl);
      toast({
        description: tMember('inviteLinkCopied'),
        variant: 'success',
      });
    } catch {
      toast({
        variant: 'destructive',
        description: t('copyFailed'),
      });
    }
  };

  // A restored empty snapshot has no usable rows yet. Keep the list layout
  // while verifying it, instead of a blank page or premature onboarding.
  const refreshing = online && tripsQuery.isFetching;
  const verifyingEmpty =
    refreshing && tripsQuery.data?.length === 0 && !showCreateModal && !showJoinModal;
  if (!hydrated || needsInitialPlaceholder(tripsQuery, online) || verifyingEmpty) {
    return (
      <TripsPageSkeleton
        archived={tab === 'archived'}
        count={verifyingEmpty && !tripsQuery.isError ? 0 : undefined}
      />
    );
  }

  const feedback = (
    <QueryFeedback
      hasData={tripsQuery.data !== undefined && !denied}
      isError={tripsQuery.isError}
      isFetching={tripsQuery.isFetching}
      isPaused={tripsQuery.isPaused}
      onRetry={() => void tripsQuery.refetch()}
    />
  );

  if (tripsQuery.data === undefined || denied) return feedback;

  const openTrip = (code: string) => startTripLanding(queryClient, code, expectedAccount);
  const spotlight =
    tab === 'active' && !view.search.trim() && view.phase === 'all' && view.sort === 'default'
      ? selectSpotlight(visible, now)
      : null;
  const cardActions = {
    onOpenTrip: openTrip,
    onQuickExpenseIntent: prepareQuickExpense,
    onCopyCode: copyHashCode,
    onToggleArchive: requestArchive,
    disabled: !online || archiveSending,
  };
  // Keep navigation and search available while an empty view is being checked.
  const checkingEmptyView = refreshing && visible.length === 0;
  const pendingTab = checkingEmptyView && (
    <p role="status" className="py-12 text-center text-muted-foreground">
      {t('card.loading')}
    </p>
  );
  const list = (
    <>
      <TripListControls
        key={tab}
        value={view}
        count={checkingEmptyView ? null : visible.length}
        onChange={setView}
      />
      {spotlight && (
        <JourneySpotlight
          {...cardActions}
          journey={spotlight}
          now={now}
          estimate={estimates?.get(spotlight.trip.id)}
          version={tripsQuery.dataUpdatedAt}
          online={online && !tripsQuery.isError}
          onRecord={openQuickExpense}
        />
      )}
      <TripList
        {...cardActions}
        now={now}
        estimates={estimates}
        trips={spotlight ? visible.filter((trip) => trip.id !== spotlight.trip.id) : visible}
        sort={view.sort}
        onQuickExpense={tab === 'active' ? openQuickExpense : undefined}
      />
    </>
  );

  return (
    <div className="container mx-auto max-w-6xl px-4 pb-6 pt-3 md:pt-5">
      {feedback}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1
          ref={heading}
          tabIndex={-1}
          className="sr-only focus:not-sr-only md:not-sr-only md:min-w-0 md:grow md:text-2xl md:font-bold [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('title')}
        </h1>
        {trips.length > 0 &&
          (refreshing && visible.length > 0 ? (
            <span
              role="status"
              className="min-w-0 text-sm font-medium text-primary [overflow-wrap:anywhere]"
            >
              {t('refreshingList')}
            </span>
          ) : (
            <TripListClock now={now} />
          ))}
        {trips.length > 0 && (
          <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
            <Button
              onClick={() => setShowCreateModal(true)}
              disabled={!online}
              variant="outline"
              className="h-auto min-h-12 max-w-full gap-1 px-2 sm:px-4 whitespace-normal [overflow-wrap:anywhere]"
            >
              <Plus size={16} />
              {t('createTrip')}
            </Button>
            <Button
              onClick={() => setShowJoinModal(true)}
              disabled={!online}
              variant="ghost"
              className="h-auto min-h-12 max-w-full gap-1 px-2 sm:px-4 whitespace-normal [overflow-wrap:anywhere] text-primary"
            >
              <UserPlus size={16} />
              {t('joinTrip')}
            </Button>
          </div>
        )}
      </div>

      {trips.length === 0 && tab !== 'archived' ? (
        !tripsQuery.isFetching && (
          <EmptyTripsState
            onCreate={() => setShowCreateModal(true)}
            onJoin={() => setShowJoinModal(true)}
            disabled={!online}
          />
        )
      ) : archivedTrips.length === 0 && tab !== 'archived' ? (
        list
      ) : (
        <Tabs
          value={tab}
          onValueChange={(value) => {
            if (!sending.current) setTab(value);
          }}
        >
          <TabsList className="mb-3 flex h-auto justify-start gap-1 sm:gap-2 rounded-none border-b bg-transparent p-0">
            <TabsTrigger
              ref={activeTab}
              value="active"
              disabled={archiveSending}
              className={tripTabClass}
            >
              {t('tabActive')}
              {` (${activeTrips.length})`}
            </TabsTrigger>
            <TabsTrigger
              ref={archivedTab}
              value="archived"
              disabled={archiveSending}
              className={tripTabClass}
            >
              {t('tabArchived')}
              {` (${archivedTrips.length})`}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="active">
            {activeTrips.length === 0
              ? pendingTab || (
                  <div className="py-12 text-center">
                    <p className="text-muted-foreground">{t('noActiveTrips')}</p>
                    <Button
                      variant="ghost"
                      className="mt-4 min-h-12"
                      onClick={() => setTab('archived')}
                    >
                      {t('tabArchived')}
                    </Button>
                  </div>
                )
              : list}
          </TabsContent>

          <TabsContent value="archived">
            {archivedTrips.length === 0
              ? pendingTab || (
                  <p className="py-12 text-center text-muted-foreground">{t('noArchivedTrips')}</p>
                )
              : list}
          </TabsContent>
        </Tabs>
      )}

      <AlertDialog
        open={!!selectedTrip}
        onOpenChange={(open) => {
          if (!open && !sending.current) setArchiveTarget(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreArchiveFocus();
          }}
          onEscapeKeyDown={(event) => {
            if (sending.current) event.preventDefault();
          }}
          className="max-h-[85dvh] w-[calc(100%_-_2rem)] overflow-y-auto rounded-2xl"
        >
          <AlertDialogTitle>
            {t(selectedTrip?.archived_at != null ? 'unarchive' : 'archive')}
          </AlertDialogTitle>
          <p className="break-words font-semibold">{selectedTrip?.name}</p>
          <AlertDialogDescription>{t('archiveHint')}</AlertDialogDescription>
          {archiveError && (
            <p role="alert" className="text-sm text-destructive">
              {t('archiveFailed')}
            </p>
          )}
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="min-h-12" disabled={archiveSending}>
              {t('cancelArchive')}
            </AlertDialogCancel>
            <Button
              className="min-h-12 whitespace-normal"
              disabled={!online || archiveSending}
              onClick={() => void toggleArchive()}
            >
              {t(
                archiveSending
                  ? 'archiveSending'
                  : selectedTrip?.archived_at != null
                    ? 'unarchive'
                    : 'archive'
              )}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {quickExpenseTrip && (
        <TripExpenseQuickAdd
          tripId={quickExpenseTrip.code}
          initialActivity={quickExpenseTrip.activity}
          open
          path="picker"
          onClose={() => setQuickExpenseTrip(null)}
        />
      )}

      {/* Create Trip Dialog */}
      <CreateTripDialog
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={(trip) => router.push(ROUTES.TRIP_DETAIL(trip.id))}
      />

      {/* Join Trip Dialog */}
      <JoinTripDialog
        open={showJoinModal}
        onClose={() => setShowJoinModal(false)}
        onSuccess={(trip) => {
          toast({
            description: t('join.success'),
            variant: 'success',
          });
          void queryClient.invalidateQueries({ queryKey: tripKeys.list });

          queryClient.invalidateQueries({ queryKey: tripKeys.all(trip.id) });
          router.push(ROUTES.TRIP_DETAIL(trip.id));
        }}
      />
    </div>
  );
}
