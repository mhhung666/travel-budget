'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getActivityExpenses } from '@/actions';
import { unwrapActionResult } from '@/lib/actionQuery';
import { tripKeys } from '@/hooks/queries/keys';
import { journeyRecap } from '@travel-budget/companion';
import { useOnlineStatus } from './useOnlineStatus';
import { useLocalMinute } from './useLocalMinute';
import { useParams, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { itineraryDayAnchorId } from '@/components/trips/detail/itinerary';
import type { LocationOption } from '@/components/location/LocationAutocomplete';
import { useTripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import {
  useChecklists,
  useItinerary,
  useItineraryMutations,
  usePhotos,
  useSettlement,
  useTrip,
  useTripCollectionLinks,
  useTripShell,
} from '@/hooks/queries';
import type { ActivityPayload } from '@/hooks/queries/useItineraryMutations';
import { useToast } from '@/hooks/use-toast';
import { useEditTrip } from '@/hooks/useEditTrip';
import { activityTimingLabels } from '@/lib/activityTiming';
import {
  activityImportKind,
  dayDateFromTrip,
  matchHotelBrand,
  parseAirports,
  parseFlightNo,
  parseNights,
} from '@/lib/collectionImport';
import { exportItinerary, type ExportFormat } from '@/lib/exporters';
import { activityAnchorId, projectItineraryContinuations } from '@/lib/itineraryContinuations';
import { toDateOnly, tripDateList } from '@/lib/itineraryDayTarget';
import { intlLocale } from '@/lib/relativeTime';
import { getTripPhase, ongoingDayNumber, localDateKey } from '@/lib/tripStatus';
import type {
  CreateFlightRecordInput,
  CreateStayRecordInput,
  ItineraryDayTargetInput,
} from '@/lib/validation';
import type { Activity, ItineraryDay, TripPhoto } from '@/types';

export interface CollectionImportDraftState {
  kind: 'flight' | 'stay';
  flightDefaults?: Partial<CreateFlightRecordInput>;
  stayDefaults?: Partial<CreateStayRecordInput>;
}

export function useItineraryPageController() {
  const [pdfOpen, setPdfOpen] = useState(false);
  const params = useParams();
  const tripId = params.id as string;
  const tItinerary = useTranslations('itinerary');
  const tAct = useTranslations('itinerary.activities');
  const tExport = useTranslations('export');
  const tTime = useTranslations('itinerary.timing');
  const tCommon = useTranslations('common');
  const locale = useLocale();

  const { toast } = useToast();

  const requestedActivity = useSearchParams().get('activity');
  const itineraryQuery = useItinerary(tripId, true, !!requestedActivity);
  const { data: days = [], isLoading: loading } = itineraryQuery;
  const continuations = useMemo(() => projectItineraryContinuations(days), [days]);
  const tripQuery = useTrip(tripId);
  const { data: trip } = tripQuery;
  const shellQuery = useTripShell(tripId);
  const { data: shell, refetch: refreshShell } = shellQuery;
  const now = useLocalMinute();
  const today = localDateKey(now);
  useEffect(() => {
    if (shell?.role && shell.today_date !== today) void refreshShell?.();
  }, [shell?.role, shell?.today_date, refreshShell, today]);
  const phase = trip ? getTripPhase(trip.start_date, trip.end_date, now).phase : null;
  // Secondary overview data is phase-specific and does not block itinerary content.
  const checklistQuery = useChecklists(tripId, phase === 'preTrip');
  const { data: checklists } = checklistQuery;
  const settlementQuery = useSettlement(tripId, phase === 'postTrip');
  const { data: settlement } = settlementQuery;
  const isAdmin = shell?.role === 'admin';
  const isMember = shell?.role != null;
  const { openAddExpense, memberId } = useTripSpaceActions();
  const online = useOnlineStatus();
  const canReview =
    !!memberId &&
    isMember &&
    phase === 'postTrip' &&
    online &&
    !!shell &&
    shell.id === trip?.id &&
    !!settlement?.settlementRevision &&
    ![tripQuery, shellQuery, settlementQuery].some((q) => q.isError || q.isFetching || q.isPaused);
  const recap =
    canReview && shell.ledger
      ? journeyRecap({
          userId: memberId,
          today,
          currency: shell.ledger.baseCurrency,
          startDate: shell.start_date?.slice(0, 10) ?? null,
          endDate: shell.end_date?.slice(0, 10) ?? null,
          expenseCount: shell.expense_count,
          personalBudget: shell.budget?.total ?? null,
          mySpent: shell.total_spent,
          settlement,
          transfers: settlement.transactions,
        })
      : null;
  // 當天相片：與相簿頁共用同一份 query 快取（一趟旅程只查一次），在這裡依行程日分組。
  // 成員限定——usePhotos 無公開 fallback；非成員（含分享頁訪客）連問都不必問，故用 isMember 擋掉。
  const activityExpenseQuery = useQuery({
    queryKey: tripKeys.activityExpenses(tripId),
    queryFn: async () => unwrapActionResult(await getActivityExpenses(tripId)),
    enabled: isMember && days.length > 0,
  });
  const expenseGroups = useMemo(
    () => new Map(activityExpenseQuery.data?.groups.map((group) => [group.activityId, group])),
    [activityExpenseQuery.data]
  );
  const dayTotals = useMemo(() => {
    const costs = activityExpenseQuery.data;
    if (!isMember || activityExpenseQuery.isError || !costs?.days) return undefined;
    return new Map(costs.days.map((d) => [d.dayId, d.total]));
  }, [isMember, activityExpenseQuery.data, activityExpenseQuery.isError]);
  const focusedActivity = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedActivity) {
      focusedActivity.current = null;
      return;
    }
    if (!isMember || itineraryQuery.isFetching || itineraryQuery.isError || !itineraryQuery.data)
      return;
    const day = days.find((d) => d.activities.some((a) => a.id === requestedActivity));
    const key = day ? activityAnchorId(day.id, requestedActivity) : requestedActivity;
    if (focusedActivity.current === key) return;
    const frame = requestAnimationFrame(() => {
      const target = day && document.getElementById(key);
      if (target) {
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
      } else if (!day) {
        toast({ title: tAct('missing') });
      } else return;
      focusedActivity.current = key;
    });
    return () => cancelAnimationFrame(frame);
  }, [
    requestedActivity,
    isMember,
    days,
    itineraryQuery.data,
    itineraryQuery.isFetching,
    itineraryQuery.isError,
    tAct,
    toast,
  ]);
  const photosQuery = usePhotos(tripId, isMember);
  const { data: photos = [] } = photosQuery;
  const { create, update, remove, mutateActivity } = useItineraryMutations(tripId);
  // 行程資訊卡（原在支出分頁）：行程分頁成為空間落點後改掛這裡
  const { editTripDialog, handleEditTrip } = useEditTrip(tripId);

  const buildExport = (format: ExportFormat) =>
    exportItinerary(days, format, {
      heading: tExport('itinerary.heading'),
      timing: activityTimingLabels(tTime),
      startDate: toDateOnly(trip?.start_date),
      activityColumn: tTime('activity'),
      startColumn: tTime('csvStart'),
      endColumn: tTime('csvEnd'),
      day: (n) => tExport('itinerary.day', { n }),
      columns: {
        day: tExport('itinerary.colDay'),
        title: tExport('itinerary.colTitle'),
        content: tExport('itinerary.colContent'),
      },
      activityTypes: {
        sightseeing: tAct('types.sightseeing'),
        food: tAct('types.food'),
        flight: tAct('types.flight'),
        ground_transport: tAct('types.ground_transport'),
        transport: tAct('types.transport'),
        accommodation: tAct('types.accommodation'),
        shopping: tAct('types.shopping'),
        activity: tAct('types.activity'),
        other: tAct('types.other'),
      },
    });

  const photosByDay = useMemo(() => {
    const map = new Map<string, TripPhoto[]>();
    for (const photo of photos) {
      if (!photo.itinerary_day_id) continue;
      const list = map.get(photo.itinerary_day_id);
      if (list) list.push(photo);
      else map.set(photo.itinerary_day_id, [photo]);
    }
    return map;
  }, [photos]);

  // 放大檢視當天相片：唯讀（編輯／刪除留在相簿頁一處）。dayId 決定 lightbox 拿哪一組相片。
  const [viewingPhotos, setViewingPhotos] = useState<{ dayId: string; index: number } | null>(null);
  const viewingDayPhotos = viewingPhotos ? (photosByDay.get(viewingPhotos.dayId) ?? []) : [];

  // Dialog states
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dayEditorFocus, setDayEditorFocus] = useState<'notes' | undefined>();
  const [dialogMode, setDialogMode] = useState<'add' | 'edit'>('add');
  const [editingDay, setEditingDay] = useState<ItineraryDay | null>(null);
  // 輕量單一活動對話框；activity 未給＝新增、給了＝編輯該筆。null＝關閉。
  const [activityDialog, setActivityDialog] = useState<{
    day: ItineraryDay;
    activity?: Activity;
  } | null>(null);
  const activityReturnFocus = useRef<{ dayId: string; activityId?: string } | null>(null);
  const itineraryContent = useRef<HTMLDivElement>(null);
  const [deletingDay, setDeletingDay] = useState<ItineraryDay | null>(null);
  // 待確認刪除的單筆活動；null＝關閉確認框。
  const [deletingActivity, setDeletingActivity] = useState<{
    day: ItineraryDay;
    activity: Activity;
  } | null>(null);
  // 「帶入旅行成就」對話框（交通→飛行 / 住宿→住宿，預填自活動）；null＝關閉。
  const [importing, setImporting] = useState<CollectionImportDraftState | null>(null);

  // 我已帶入成就的活動 id（顯示已帶入、防重複）；頁面有交通/住宿活動才需要查。
  const hasImportable = days.some((d) =>
    d.activities.some((a) => activityImportKind(a.type) !== null)
  );
  const linksQuery = useTripCollectionLinks(tripId, isMember && hasImportable);
  const { data: links } = linksQuery;
  // 帶入時鎖定的連結旅程＝當下旅程（用解析後的 ObjectId，避免與 hash_code 網址不一致）。
  const lockedTrip = useMemo(() => (trip ? { id: trip.id, name: trip.name } : null), [trip]);
  const importedActivityIds = new Set([
    ...(links?.flight_activity_ids ?? []),
    ...(links?.stay_activity_ids ?? []),
  ]);
  const activeDayNumber = trip ? ongoingDayNumber(trip.start_date, trip.end_date, now) : null;
  const datesByDayId = useMemo(
    () => new Map(days.map((day) => [day.id, dayDateFromTrip(trip?.start_date, day.day_number)])),
    [days, trip?.start_date]
  );
  const dialogDayNumber = dialogMode === 'edit' ? (editingDay?.day_number ?? 0) : 0;
  const dialogDayDate = dayDateFromTrip(trip?.start_date, dialogDayNumber);
  const usedDayNumbers = useMemo(() => days.map((day) => day.day_number), [days]);
  // 旅程範圍內是否還有可新增的日期；全滿時入口改成「查看行程日期」。
  const allDatesCreated = useMemo(() => {
    const dates = tripDateList(trip?.start_date, trip?.end_date);
    if (dates.length === 0) return false;
    const used = new Set(usedDayNumbers);
    return dates.every((_, index) => used.has(index + 1));
  }, [trip?.start_date, trip?.end_date, usedDayNumbers]);

  // 帶入＝開預填的補登對話框：日期由旅程出發日推第 N 天，其餘從活動文字啟發式帶出。
  const handleImportActivity = (day: ItineraryDay, activity: Activity) => {
    if (!linksQuery.data || linksQuery.isError) return;
    const kind = activityImportKind(activity.type);
    if (!kind) return;
    const date = dayDateFromTrip(trip?.start_date, day.day_number);
    const base = {
      trip_id: tripId,
      source_activity_id: activity.id,
      ...(date ? { date, check_in: date } : {}),
    };
    if (kind === 'flight') {
      const text = `${activity.title} ${activity.note}`;
      const parsed = parseFlightNo(text);
      const airports = parseAirports(text);
      setImporting({
        kind,
        flightDefaults: {
          trip_id: base.trip_id,
          source_activity_id: base.source_activity_id,
          ...(date ? { date } : {}),
          ...(parsed ? { airline: parsed.airline, flight_no: parsed.flightNo } : {}),
          ...(airports ? { from_airport: airports.from, to_airport: airports.to } : {}),
        },
      });
    } else {
      const brand = matchHotelBrand(activity.title);
      const city = activity.location?.name ?? day.location?.name ?? '';
      const nights = parseNights(`${activity.title} ${activity.note}`);
      setImporting({
        kind,
        stayDefaults: {
          trip_id: base.trip_id,
          source_activity_id: base.source_activity_id,
          ...(date ? { check_in: date } : {}),
          hotel_name: activity.title,
          ...(brand ? { brand } : {}),
          ...(city ? { city } : {}),
          ...(nights ? { nights } : {}),
        },
      });
    }
  };

  const handleAddDay = () => {
    setDialogMode('add');
    setEditingDay(null);
    setDialogOpen(true);
  };

  /**
   * 捲到某一天的卡片並把焦點放上去。錨點自身帶 `scroll-mt-*`（含 sticky 頁首高度），
   * 所以用 scrollIntoView 即可，不必重算 offset；並尊重「減少動態效果」。
   */
  const [pendingFocusDay, setPendingFocusDay] = useState<number | null>(null);
  const focusDayCard = useCallback((dayNumber: number) => {
    const el = document.getElementById(itineraryDayAnchorId(dayNumber));
    if (!el) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    el.focus({ preventScroll: true });
  }, []);

  // 等待刷新後的卡片掛載且對話框關閉，避免網路較慢時遺失定位。
  useEffect(() => {
    if (
      pendingFocusDay === null ||
      dialogOpen ||
      !days.some((day) => day.day_number === pendingFocusDay)
    )
      return;
    const frame = requestAnimationFrame(() => {
      focusDayCard(pendingFocusDay);
      setPendingFocusDay(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocusDay, dialogOpen, days, focusDayCard]);

  // 從新增表單跳去看已建立的那天；有草稿時先確認，避免默默丟掉未儲存內容。
  const handleViewExistingDay = (dayNumber: number) => {
    setDialogOpen(false);
    requestAnimationFrame(() => focusDayCard(dayNumber));
  };

  const handleEditDay = (day: ItineraryDay, focus?: 'notes') => {
    setDayEditorFocus(focus);
    setDialogMode('edit');
    setEditingDay(day);
    setDialogOpen(true);
  };

  // 卡片上的「新增活動」捷徑：開輕量單一活動對話框（不開整天編輯）。
  const handleAddActivity = (day: ItineraryDay) => {
    activityReturnFocus.current = null;
    setActivityDialog({ day });
  };

  // 活動列上的「編輯」捷徑：同一個輕量對話框，預填該筆活動。
  const handleEditActivity = (day: ItineraryDay, activity: Activity) => {
    activityReturnFocus.current = null;
    setActivityDialog({ day, activity });
  };

  const closeActivityDialog = () => {
    if (!activityDialog) return;
    activityReturnFocus.current = {
      dayId: activityDialog.day.id,
      activityId: activityDialog.activity?.id,
    };
    setActivityDialog(null);
  };

  const restoreActivityFocus = (event: Event) => {
    event.preventDefault();
    // A loading dialog can unmount when the form loads. Restore only on an actual close.
    const target = activityReturnFocus.current;
    if (!target) return;
    activityReturnFocus.current = null;
    const { dayId, activityId } = target;
    const button = activityId
      ? document
          .getElementById(activityAnchorId(dayId, activityId))
          ?.querySelector('[data-itinerary-activity-menu]')
      : document.getElementById(`itinerary-add-activity-${dayId}`);
    const fallback = document.getElementById(`batch-day-${dayId}`) ?? itineraryContent.current;
    (button instanceof HTMLElement ? button : fallback)?.focus();
  };

  // 單筆活動寫入；保留開啟表單時的活動 snapshot，避免舊草稿覆蓋。
  const handleActivitySubmit = async (payload: ActivityPayload) => {
    if (!activityDialog) return;
    const { day, activity } = activityDialog;
    await mutateActivity.mutateAsync({
      dayId: day.id,
      data: activity
        ? {
            operation: 'update',
            activity_id: activity.id,
            activity: payload,
            expected_activity_revision: activity.revision,
          }
        : { operation: 'add', activity: payload },
    });
    toast({
      title: activity
        ? tAct('updatedInDay', { dayNumber: day.day_number })
        : tAct('addedToDay', { dayNumber: day.day_number }),
    });
  };

  // 活動列上的「刪除」：先開確認框避免誤按，確認後才真的移除。
  const handleDeleteActivity = (day: ItineraryDay, activity: Activity) => {
    activityReturnFocus.current = { dayId: day.id, activityId: activity.id };
    setDeletingActivity({ day, activity });
  };

  const confirmDeleteActivity = async () => {
    if (!deletingActivity) return;
    const { day, activity } = deletingActivity;
    try {
      await mutateActivity.mutateAsync({
        dayId: day.id,
        data: {
          operation: 'delete',
          activity_id: activity.id,
          expected_activity_revision: activity.revision,
        },
      });
      toast({ title: tAct('removedFromDay', { dayNumber: day.day_number }) });
      activityReturnFocus.current = { dayId: day.id };
      setDeletingActivity(null);
    } catch {
      // The mutation reports the translated error; keep the original snapshot.
    }
  };

  const handleDeleteDay = (dayId: string) => {
    const day = days.find((d) => d.id === dayId);
    if (day) setDeletingDay(day);
  };

  const confirmDeleteDay = async () => {
    if (!deletingDay) return;
    const dayNumber = deletingDay.day_number;
    try {
      await remove.mutateAsync(deletingDay.id);
      toast({
        title: tItinerary('success.deleted', { dayNumber }),
      });
      setDeletingDay(null);
    } catch (err: unknown) {
      toast({
        title: tCommon('errorTitle'),
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    }
  };

  const handleDialogSubmit = async (data: {
    title: string;
    content: string;
    location: LocationOption | null;
    target?: ItineraryDayTargetInput;
  }) => {
    if (dialogMode === 'add') {
      // 真正的 dayNumber 由 server 依日期算出，不用清單長度推算。
      const created = await create.mutateAsync(data);
      const createdDate = dayDateFromTrip(trip?.start_date, created.day_number);
      toast({
        title: createdDate
          ? tItinerary('dayTarget.createdOn', {
              dayNumber: created.day_number,
              date: new Intl.DateTimeFormat(intlLocale(locale), {
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC',
              }).format(new Date(`${createdDate}T00:00:00Z`)),
            })
          : tItinerary('success.created', { dayNumber: created.day_number }),
      });
      setPendingFocusDay(created.day_number);
    } else if (editingDay) {
      await update.mutateAsync({
        dayId: editingDay.id,
        data: { ...data, expected_revision: editingDay.revision },
      });
      toast({
        title: tItinerary('success.updated', { dayNumber: editingDay.day_number }),
      });
    }
  };

  const notifyCollectionImported = () => toast({ title: tAct('importedSuccess') });

  return {
    tripId,
    tItinerary,
    tAct,
    tExport,
    tTime,
    tCommon,
    itineraryQuery,
    tripQuery,
    checklistQuery,
    settlementQuery,
    linksQuery,
    photosQuery,
    mutateActivity,
    days,
    loading,
    continuations,
    trip,
    shell,
    now,
    today,
    phase,
    checklists,
    settlement: !isMember && !settlementQuery.isError ? settlement : undefined,
    recap,
    isAdmin,
    isMember,
    activityExpenseQuery,
    dayTotals,
    expenseGroups,
    openAddExpense,
    editTripDialog,
    handleEditTrip,
    buildExport,
    photosByDay,
    viewingPhotos,
    setViewingPhotos,
    viewingDayPhotos,
    pdfOpen,
    setPdfOpen,
    dialogOpen,
    setDialogOpen,
    dayEditorFocus,
    dialogMode,
    editingDay,
    activityDialog,
    itineraryContent,
    deletingDay,
    setDeletingDay,
    deletingActivity,
    setDeletingActivity,
    importing,
    setImporting,
    hasImportable,
    lockedTrip,
    importedActivityIds,
    activeDayNumber,
    datesByDayId,
    dialogDayNumber,
    dialogDayDate,
    usedDayNumbers,
    allDatesCreated,
    focusDayCard,
    handleImportActivity,
    handleAddDay,
    handleViewExistingDay,
    handleEditDay,
    handleAddActivity,
    handleEditActivity,
    closeActivityDialog,
    restoreActivityFocus,
    handleActivitySubmit,
    handleDeleteActivity,
    confirmDeleteActivity,
    handleDeleteDay,
    confirmDeleteDay,
    handleDialogSubmit,
    notifyCollectionImported,
  };
}

export type ItineraryPageController = ReturnType<typeof useItineraryPageController>;
