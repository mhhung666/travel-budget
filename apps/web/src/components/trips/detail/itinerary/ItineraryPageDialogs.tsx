'use client';

import { FlightRecordDialog, StayRecordDialog } from '@/components/collections/DeferredDialogs';
import { PhotoLightbox } from '@/components/trips/detail/album';
import { ItineraryDayDate } from '@/components/trips/detail/itinerary';
import {
  ActivityFormDialog,
  EditTripDialog,
  ItineraryDayDialog,
  ItineraryImportDialog,
} from '@/components/trips/DeferredDialogs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { ItineraryPageController } from '@/hooks/useItineraryPageController';
import { activityTimingLabels, activityTimingText } from '@/lib/activityTiming';
import { dayDateFromTrip, isTripDayOutsideRange } from '@/lib/collectionImport';
import { toDateOnly } from '@/lib/itineraryDayTarget';

export function ItineraryPageDialogs({ controller: c }: { controller: ItineraryPageController }) {
  const {
    tripId,
    trip,
    tripStart,
    days,
    isAdmin,
    tItinerary,
    tAct,
    tTime,
    tCommon,
    viewingDayPhotos,
    viewingPhotos,
    setViewingPhotos,
    editTripDialog,
    handleEditTrip,
    aiImportOpen,
    setAiImportOpen,
    existingImportDates,
    handleAiImported,
    dayEditorFocus,
    dialogMode,
    dialogOpen,
    setDialogOpen,
    handleDialogSubmit,
    editingDay,
    dialogDayNumber,
    dialogDayDate,
    usedDayNumbers,
    handleViewExistingDay,
    activityDialog,
    closeActivityDialog,
    restoreActivityFocus,
    handleActivitySubmit,
    datesByDayId,
    importing,
    setImporting,
    lockedTrip,
    notifyCollectionImported,
    deletingActivity,
    setDeletingActivity,
    mutateActivity,
    confirmDeleteActivity,
    deletingDay,
    setDeletingDay,
    confirmDeleteDay,
  } = c;

  return (
    <>
      {/* 當天相片的放大檢視（唯讀：編輯與刪除在相簿頁） */}
      <PhotoLightbox
        photos={viewingDayPhotos}
        index={viewingPhotos?.index ?? null}
        onIndexChange={(index) =>
          setViewingPhotos(index === null || !viewingPhotos ? null : { ...viewingPhotos, index })
        }
      />

      <EditTripDialog
        open={editTripDialog.open}
        onClose={editTripDialog.closeDialog}
        onSubmit={handleEditTrip}
        trip={trip ?? null}
      />

      <ItineraryImportDialog
        open={aiImportOpen}
        onClose={() => setAiImportOpen(false)}
        tripId={tripId}
        existingDates={existingImportDates}
        tripStartDate={tripStart}
        tripEndDate={toDateOnly(trip?.end_date)}
        onImported={handleAiImported}
      />

      {/* Add/Edit Dialog */}
      <ItineraryDayDialog
        initialFocus={dialogMode === 'edit' ? dayEditorFocus : undefined}
        mode={dialogMode}
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSubmit={handleDialogSubmit}
        day={editingDay}
        dayNumber={dialogDayNumber || undefined}
        date={dialogDayDate}
        outsideTripRange={isTripDayOutsideRange(dialogDayDate, trip?.end_date)}
        tripStartDate={trip?.start_date}
        tripEndDate={trip?.end_date}
        usedDayNumbers={usedDayNumbers}
        onViewExistingDay={handleViewExistingDay}
        onOpenTripSettings={isAdmin ? editTripDialog.openDialog : undefined}
      />

      {/* 卡片捷徑：手機友善的單一活動新增/編輯（不開整天編輯） */}
      <ActivityFormDialog
        open={!!activityDialog}
        onClose={closeActivityDialog}
        onCloseAutoFocus={restoreActivityFocus}
        onFallbackCloseAutoFocus={restoreActivityFocus}
        onSubmit={handleActivitySubmit}
        tripId={tripId}
        dayNumber={
          days.find((day) => day.id === activityDialog?.day.id)?.day_number ??
          activityDialog?.day.day_number
        }
        date={activityDialog ? datesByDayId.get(activityDialog.day.id) : null}
        endDate={toDateOnly(trip?.end_date)}
        activity={activityDialog?.activity ?? null}
      />

      {/* 交通/住宿活動「帶入旅行成就」：預填的補登對話框（個人紀錄，任何成員可用） */}
      <FlightRecordDialog
        open={importing?.kind === 'flight'}
        onOpenChange={(open) => !open && setImporting(null)}
        editing={null}
        defaults={importing?.flightDefaults ?? null}
        lockedTrip={lockedTrip}
        onSaved={notifyCollectionImported}
      />
      <StayRecordDialog
        open={importing?.kind === 'stay'}
        onOpenChange={(open) => !open && setImporting(null)}
        editing={null}
        defaults={importing?.stayDefaults ?? null}
        lockedTrip={lockedTrip}
        onSaved={notifyCollectionImported}
      />

      {/* 單筆活動刪除確認 */}
      <AlertDialog
        open={!!deletingActivity}
        onOpenChange={(open) => !open && !mutateActivity.isPending && setDeletingActivity(null)}
      >
        <AlertDialogContent
          className="max-h-[85dvh] overflow-y-auto"
          onCloseAutoFocus={restoreActivityFocus}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{tAct('removeConfirm')}</AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line [overflow-wrap:anywhere]">
              {deletingActivity &&
                `${tAct('removeConfirmMessage', {
                  title: deletingActivity.activity.title,
                  dayNumber: deletingActivity.day.day_number,
                })}\n${
                  activityTimingText(
                    deletingActivity.activity,
                    deletingActivity.day.day_number,
                    datesByDayId.get(deletingActivity.day.id),
                    activityTimingLabels(tTime)
                  ).summary
                }`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:gap-0">
            <AlertDialogCancel className="mt-0" disabled={mutateActivity.isPending}>
              {tCommon('cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmDeleteActivity();
              }}
              disabled={mutateActivity.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {tCommon('confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Day Confirmation Dialog */}
      <AlertDialog open={!!deletingDay} onOpenChange={(open) => !open && setDeletingDay(null)}>
        <AlertDialogContent className="max-h-[85dvh] overflow-y-auto [overflow-wrap:anywhere]">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tItinerary('deleteConfirm', { dayNumber: deletingDay?.day_number ?? '' })}
            </AlertDialogTitle>
            {deletingDay && (
              <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
                <p>{deletingDay.title}</p>
                <ItineraryDayDate
                  date={dayDateFromTrip(trip?.start_date, deletingDay.day_number)}
                />
                <p>
                  {tAct('heading')} · {deletingDay.activities.length}
                </p>
              </div>
            )}
            <AlertDialogDescription>{tItinerary('deleteMessage')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteDay}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {tCommon('confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
