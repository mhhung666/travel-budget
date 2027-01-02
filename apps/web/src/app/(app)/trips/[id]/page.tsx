'use client';

import { CalendarDays, Plus } from 'lucide-react';
import { EmptyState } from '@/components/common';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { QueryFeedback } from '@/components/common/QueryFeedback';
import { QueryStatus } from '@/components/common/QueryStatus';
import { ExportMenu } from '@/components/export';
import ItineraryExportDialog from '@/components/export/ItineraryExportDialog';
import { ItinerarySkeleton } from '@/components/skeletons';
import { tripColumns } from '@/components/trips/space/tripLayout';
import {
  ItineraryDayCard,
  ItineraryDayNav,
  itineraryDayAnchorId,
} from '@/components/trips/detail/itinerary';
import { ActivityBatchDeletionProvider } from '@/components/trips/detail/itinerary/ActivityBatchDeletion';
import { ItineraryPageDialogs } from '@/components/trips/detail/itinerary/ItineraryPageDialogs';
import { TripFriendPrompt } from '@/components/friends/TripFriendPrompt';
import { TripDraftNotice } from '@/components/trips/detail/TripDraftNotice';
import TripContextOverview from '@/components/trips/detail/TripContextOverview';
import { Button } from '@/components/ui/button';
import { useItineraryPageController } from '@/hooks/useItineraryPageController';
import { isTripDayOutsideRange } from '@/lib/collectionImport';
import { toDateOnly } from '@/lib/itineraryDayTarget';

/**
 * 行程空間的「行程」分頁，同時是空間落點（trips/[id]）：行程資訊卡 + 每日行程卡。
 * 隨手記／清單為本分頁的子分頁（見 TripSpaceShell 的子分頁列）。
 */
export default function ItineraryPage() {
  return (
    <ClientQueryBoundary fallback={<ItinerarySkeleton />}>
      <ItineraryPageContent />
    </ClientQueryBoundary>
  );
}

function ItineraryPageContent() {
  const c = useItineraryPageController();
  const {
    tripId,
    tItinerary,
    itineraryQuery,
    tripQuery,
    checklistQuery,
    settlementQuery,
    linksQuery,
    photosQuery,
    days,
    loading,
    continuations,
    trip,
    shell,
    phase,
    checklists,
    settlement,
    isAdmin,
    isMember,
    activityExpenseQuery,
    dayTotals,
    expenseGroups,
    openAddExpense,
    editTripDialog,
    photosByDay,
    setViewingPhotos,
    exportFormat,
    setExportFormat,
    itineraryContent,
    hasImportable,
    importedActivityIds,
    activeDayNumber,
    datesByDayId,
    allDatesCreated,
    focusDayCard,
    handleAddDay,
    handleEditDay,
    handleAddActivity,
    handleDeleteDay,
    handleEditActivity,
    handleDeleteActivity,
    handleImportActivity,
  } = c;

  if (loading) {
    return <ItinerarySkeleton />;
  }

  if (itineraryQuery.data === undefined) return <QueryStatus query={itineraryQuery} />;

  return (
    <ActivityBatchDeletionProvider
      key={shell?.id ?? tripId}
      tripId={shell?.id ?? tripId}
      days={days}
      dates={datesByDayId}
      isAdmin={isAdmin}
    >
      <div
        ref={itineraryContent}
        tabIndex={-1}
        className={`${tripColumns.itinerary} py-4 scroll-mt-[calc(var(--trip-space-header-height,50svh)+4rem)]`}
      >
        {isMember && trip && <TripFriendPrompt key={trip.id} tripId={trip.id} />}
        <QueryStatus query={tripQuery} />
        {phase === 'preTrip' && <QueryStatus query={checklistQuery} />}
        {phase === 'postTrip' && <QueryStatus query={settlementQuery} />}
        <QueryStatus query={itineraryQuery} />
        {isMember && hasImportable && <QueryStatus query={linksQuery} />}
        {photosQuery && (
          <QueryFeedback
            hasData={c.hasPhotoData}
            isError={photosQuery.isError}
            isFetching={photosQuery.isFetching}
            isPaused={photosQuery.isPaused}
            onRetry={() => void photosQuery.refetch()}
          />
        )}
        {isMember && (activityExpenseQuery.isError || activityExpenseQuery.isPaused) && (
          <QueryFeedback
            hasData={false}
            isError={activityExpenseQuery.isError}
            isFetching={activityExpenseQuery.isFetching}
            isPaused={activityExpenseQuery.isPaused}
            onRetry={() => void activityExpenseQuery.refetch()}
          />
        )}
        {isMember && shell && !tripQuery.isError && shell.id === trip?.id && (
          <TripDraftNotice tripId={shell.id} routeId={tripId} />
        )}
        {trip && (
          <TripContextOverview
            trip={trip}
            days={days}
            solo={shell?.member_count === 1}
            todaySpent={shell?.today_date === c.today ? shell?.today_spent : undefined}
            now={c.now}
            mySpent={shell?.total_spent}
            budgetTotal={shell?.budget?.total}
            checklists={checklists}
            settlement={settlement}
            recap={c.recap}
            isMember={isMember}
            isAdmin={isAdmin}
            onEdit={editTripDialog.openDialog}
            onAddExpense={() => openAddExpense()}
          />
        )}

        {/* 頁首由行程空間殼提供（分頁列已標示所在位置），此列只放動作 */}
        <div className="mb-2 flex items-center justify-end gap-2">
          {days.length === 0 && (
            <span id="export-empty-hint" className="text-sm text-muted-foreground">
              {tItinerary('emptyExportHint')}
            </span>
          )}
          <ExportMenu
            onSelectFormat={setExportFormat}
            disabled={days.length === 0}
            describedBy={days.length === 0 ? 'export-empty-hint' : undefined}
          />
          {/* 旅程內的日期都建立後就沒有可新增的目標，入口改成導向既有卡片。 */}
          {isAdmin &&
            days.length > 0 &&
            (allDatesCreated ? (
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() => focusDayCard(days[0].day_number)}
              >
                <CalendarDays className="h-4 w-4" />
                {tItinerary('dayTarget.viewDates')}
              </Button>
            ) : (
              <Button size="sm" onClick={handleAddDay} className="gap-2">
                <Plus className="h-4 w-4" />
                {tItinerary('addDay')}
              </Button>
            ))}
        </div>
        {isAdmin && days.length > 0 && allDatesCreated && (
          <p className="mb-2 text-right text-xs text-muted-foreground">
            {tItinerary('dayTarget.allDatesCreated')}
          </p>
        )}

        {exportFormat && (
          <ItineraryExportDialog
            key={`${tripId}-${isMember}`}
            format={exportFormat}
            tripName={trip?.name ?? 'trip'}
            startDate={trip?.start_date}
            tripId={tripId}
            days={days}
            isMember={isMember}
            onClose={() => setExportFormat(null)}
          />
        )}

        {/* Day cards */}
        {days.length === 0 ? (
          /* 沒有新增權限時別叫使用者去按不存在的按鈕（docs/archive/history/UX_IMPROVEMENTS.md） */
          <EmptyState
            icon={CalendarDays}
            title={tItinerary('emptyState')}
            description={tItinerary(isAdmin ? 'emptyStateHint' : 'emptyStateHintReadOnly')}
            action={
              isAdmin ? (
                <Button onClick={handleAddDay} className="gap-2">
                  <Plus className="h-4 w-4" />
                  {tItinerary('addDay')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {days.length > 1 && (
              <ItineraryDayNav
                days={days}
                datesByDayId={datesByDayId}
                todayDayNumber={activeDayNumber}
              />
            )}
            <div className="flex flex-col gap-6">
              {days.map((day) => {
                const date = datesByDayId.get(day.id) ?? null;
                return (
                  <div
                    key={day.id}
                    id={itineraryDayAnchorId(day.day_number)}
                    tabIndex={-1}
                    className="outline-none scroll-mt-[calc(var(--trip-space-header-height,0px)+4rem)] md:scroll-mt-[calc(var(--trip-space-header-height,0px)+8rem)]"
                  >
                    <ItineraryDayCard
                      isMember={isMember}
                      day={day}
                      currentTime={
                        date && date === c.today && date <= (trip?.end_date ?? '')
                          ? c.now.toTimeString().slice(0, 5)
                          : undefined
                      }
                      onRecord={isMember ? (activity) => openAddExpense({ activity }) : undefined}
                      expenseGroups={
                        isMember && !activityExpenseQuery.isError ? expenseGroups : undefined
                      }
                      dayTotal={dayTotals ? (dayTotals.get(day.id) ?? 0) : undefined}
                      expenseCurrency={activityExpenseQuery.data?.ledger.baseCurrency}
                      continuations={continuations.get(day.id)}
                      date={date}
                      tripStartDate={toDateOnly(trip?.start_date)}
                      tripEndDate={toDateOnly(trip?.end_date)}
                      outsideTripRange={isTripDayOutsideRange(date, trip?.end_date)}
                      tripId={tripId}
                      isAdmin={isAdmin}
                      onEdit={handleEditDay}
                      onAddActivity={handleAddActivity}
                      onDelete={handleDeleteDay}
                      onEditActivity={handleEditActivity}
                      onDeleteActivity={handleDeleteActivity}
                      onImportActivity={handleImportActivity}
                      importedActivityIds={importedActivityIds}
                      photos={photosByDay.get(day.id) ?? []}
                      onSelectPhoto={(index) => setViewingPhotos({ dayId: day.id, index })}
                    />
                  </div>
                );
              })}
            </div>
          </>
        )}

        <ItineraryPageDialogs controller={c} />
      </div>
    </ActivityBatchDeletionProvider>
  );
}
