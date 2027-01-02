'use client';

import { assertNoConfirmedWebWrite } from '@/lib/confirmedWebWrites';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createItineraryDay,
  updateItineraryDay,
  deleteItineraryDay,
  mutateItineraryActivity,
} from '@/actions';
import type { ActionResult, ErrorCode } from '@/actions';
import { tripKeys } from './keys';
import { invalidateOtherTripRoute } from './tripListCache';
import type { ActivityType, ExpenseAttachment, ItineraryDay, Location } from '@/types';
import { MAX_ACTIVITIES_PER_DAY } from '@/lib/itineraryLimits';
import { ActionQueryError, unwrapActionResult } from '@/lib/actionQuery';
import { useTranslations } from 'next-intl';
import type { ItineraryDayTargetInput, MutateItineraryActivityInput } from '@/lib/validation';
import { useToast } from '@/hooks/use-toast';

/** 這些失敗由新增對話框就地顯示在日期欄位旁，不另外彈 toast（草稿必須留著改日期）。 */
const CREATE_FIELD_ERROR_CODES = new Set<ErrorCode>([
  'DAY_ALREADY_EXISTS',
  'DATE_OUTSIDE_TRIP',
  'TRIP_DATES_CHANGED',
  'TRIP_START_DATE_REQUIRED',
]);

/** Unwraps an ActionResult, throwing on failure so React Query's onError fires. */
async function unwrap<T>(p: Promise<ActionResult<T>>): Promise<T> {
  return unwrapActionResult(await p);
}

/** 送往 createItineraryDay / updateItineraryDay 的單一活動 payload（snake_case，對應 activitySchema）。 */
export interface ActivityPayload {
  /** 既有子文件 ID；新增活動明確傳 null。 */
  id: string | null;
  time: string | null;
  end_time: string | null;
  end_day_offset?: number | null;
  travel_time?: import('@travel-budget/contracts').TravelTime | null;
  title: string;
  type: ActivityType;
  from_location?: Location | null;
  location?: Location | null;
  location_name: string;
  note: string;
  confirmation_code: string;
  ticket_details?: import('@travel-budget/contracts').TicketInput | null;
  /** 票券附件（只帶 key + 中繼資料；server 端以 headObject 驗證）。 */
  attachments?: ExpenseAttachment[];
}

interface DayInput {
  title: string;
  content: string;
  location?: Location | null;
  activities?: ActivityPayload[];
  /** 新增時的目標日期／第幾天；server 依此重算 dayNumber，不採信前端預覽。 */
  target?: ItineraryDayTargetInput;
}

/** 更新欄位可省略；必須攜帶開啟表單時的 revision，不以最新快取替換舊草稿的 token。 */
type UpdateDayInput = Partial<DayInput> & { expected_revision: number };

/**
 * Itinerary create/update/delete mutations for a trip.
 * Publish the returned revision before callers close the sheet or toast.
 * A follow-up read still reconciles changes from other administrators.
 */
export function useItineraryMutations(tripId: string) {
  const t = useTranslations('itinerary');
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const invalidateItinerary = () =>
    queryClient.invalidateQueries({ queryKey: tripKeys.itinerary(tripId) });
  const publishDay = async (day: ItineraryDay | string) => {
    const key = tripKeys.itinerary(tripId);
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<ItineraryDay[]>(key, (days) => {
      // Do not create a partial itinerary or resurrect an evicted private query.
      if (!days) return;
      if (typeof day === 'string') return days.filter((row) => row.id !== day);
      const previous = days.find((row) => row.id === day.id);
      if (previous && previous.revision > day.revision) return days;
      return [...days.filter((row) => row.id !== day.id), day].sort(
        (a, b) => a.day_number - b.day_number
      );
    });
    invalidateOtherTripRoute(queryClient, tripId);
    void invalidateItinerary();
    void queryClient.invalidateQueries({ queryKey: tripKeys.activity(tripId) });
    // An activity edit alone can change the route and revive an ignored issue.
    // Map keys use member IDs even when the edit was made on the code route.
    void queryClient.invalidateQueries({ queryKey: tripKeys.visitedPlaces });
  };
  const invalidateLinks = () => {
    void queryClient.invalidateQueries({ queryKey: tripKeys.expenses(tripId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.activityExpenses(tripId) });
  };
  const invalidateDayLocation = () => {
    void queryClient.invalidateQueries({ queryKey: tripKeys.list });
    void queryClient.invalidateQueries({ queryKey: tripKeys.mapPhotos });
    return queryClient.invalidateQueries({ queryKey: tripKeys.photos(tripId) });
  };

  const reportUpdateError = (error: Error) => {
    const conflict = error instanceof ActionQueryError && error.code === 'CONFLICT';
    if (conflict || (error instanceof ActionQueryError && error.code === 'NOT_FOUND')) {
      void invalidateItinerary();
    }
    toast({
      description:
        error instanceof ActionQueryError && error.code === 'ACTIVITY_LIMIT'
          ? t('activityLimit', { max: MAX_ACTIVITIES_PER_DAY })
          : t(conflict ? 'updateConflict' : 'updateFailed'),
      variant: 'destructive',
    });
  };

  // 新增失敗時要讓使用者能改選日期：同日被搶走就刷新行程日、旅程改期就刷新旅程資料，
  // 錯誤訊息由對話框就地顯示（保留草稿），這裡只負責讓可用日期重新算對。
  const reportCreateError = (error: Error) => {
    const code = error instanceof ActionQueryError ? error.code : undefined;
    if (code === 'DAY_ALREADY_EXISTS') void invalidateItinerary();
    if (
      code === 'TRIP_DATES_CHANGED' ||
      code === 'DATE_OUTSIDE_TRIP' ||
      code === 'TRIP_START_DATE_REQUIRED'
    ) {
      void queryClient.invalidateQueries({ queryKey: tripKeys.detail(tripId) });
      void invalidateItinerary();
    }
    if (!code || !CREATE_FIELD_ERROR_CODES.has(code)) reportUpdateError(error);
  };

  const create = useMutation({
    mutationFn: (data: DayInput) =>
      assertNoConfirmedWebWrite(queryClient, tripId).then(() =>
        unwrap(createItineraryDay(tripId, data))
      ),
    onError: reportCreateError,
    onSuccess: async (day) => {
      await publishDay(day);
      invalidateDayLocation();
    },
  });

  const update = useMutation({
    mutationFn: ({ dayId, data }: { dayId: string; data: UpdateDayInput }) =>
      assertNoConfirmedWebWrite(queryClient, tripId).then(() =>
        unwrap(updateItineraryDay(tripId, dayId, data))
      ),
    onError: reportUpdateError,
    onSuccess: async (day, { data }) => {
      await publishDay(day);
      if (data.activities !== undefined) invalidateLinks();
      // 行程日地點會影響旅行卡的地點行和借用此地點的相片座標。
      if (data.location !== undefined) invalidateDayLocation();
    },
  });

  const mutateActivity = useMutation({
    mutationFn: ({ dayId, data }: { dayId: string; data: MutateItineraryActivityInput }) =>
      assertNoConfirmedWebWrite(queryClient, tripId).then(() =>
        unwrap(mutateItineraryActivity(tripId, dayId, data))
      ),
    onError: reportUpdateError,
    onSuccess: async (day, { data }) => {
      await publishDay(day);
      if (data.operation === 'delete') invalidateLinks();
    },
  });

  const remove = useMutation({
    mutationFn: (dayId: string) =>
      assertNoConfirmedWebWrite(queryClient, tripId).then(() =>
        unwrap(deleteItineraryDay(tripId, dayId))
      ),
    onSuccess: async (_, id) => {
      await publishDay(id);
      invalidateDayLocation();
      invalidateLinks();
      void queryClient.invalidateQueries({ queryKey: tripKeys.stats(tripId) });
    },
  });

  return { create, update, remove, mutateActivity };
}
