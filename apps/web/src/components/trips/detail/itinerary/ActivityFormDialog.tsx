'use client';

import { useEffect, useState } from 'react';
import { parseTravelTime, ticketInputSchema } from '@travel-budget/contracts';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Activity } from '@/types';
import type { ActivityPayload } from '@/hooks/queries/useItineraryMutations';
import {
  ActivityCard,
  type ActivityDraft,
  dayActivitiesToDrafts,
  draftsToPayload,
  makeEmptyActivity,
} from './ActivityListEditor';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface ActivityFormDialogProps {
  open: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  /** 送出單一活動 payload；由父層呼叫單筆 mutateItineraryActivity。 */
  onSubmit: (activity: ActivityPayload) => Promise<void>;
  tripId: string;
  /** 對話框標題顯示「第 N 天」；可省略。 */
  dayNumber?: number;
  date?: string | null;
  endDate?: string | null;
  /** 給定既有活動＝編輯模式（預填欄位）；不給＝新增空白活動。 */
  activity?: Activity | null;
}

/**
 * 手機友善的「單一活動」對話框：只顯示一張活動卡（不含整天的標題/地點/Markdown/
 * 活動清單）。新增時把這一筆併入該天既有活動；給 activity 則預填並由父層替換原筆。
 * 需要整天欄位（標題/地點/Markdown）時才走 ItineraryDayDialog。
 */
export default function ActivityFormDialog({
  open,
  onClose,
  onCloseAutoFocus,
  onSubmit,
  tripId,
  dayNumber,
  date,
  endDate,
  activity,
}: ActivityFormDialogProps) {
  const t = useTranslations('itinerary.activities');
  const tCommon = useTranslations('common');
  const tTarget = useTranslations('itinerary.dayTarget');

  const [draft, setDraft] = useState<ActivityDraft>(makeEmptyActivity());
  const [loading, setLoading] = useState(false);
  const [validTime, setValidTime] = useState(true);
  // Keep the calendar basis fixed while editing; background refreshes require confirmation.
  const [basis, setBasis] = useState({ date, dayNumber, endDate });
  const [timeRevision, setTimeRevision] = useState(0);
  const datesChanged =
    basis.date !== date || basis.dayNumber !== dayNumber || basis.endDate !== endDate;

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 開啟對話框時重置/預填草稿，刻意的同步
      setDraft(activity ? dayActivitiesToDrafts([activity])[0] : makeEmptyActivity());
      setValidTime(true);
      setBasis({ date, dayNumber, endDate });
      setTimeRevision((revision) => revision + 1);
    }
    // Date changes are acknowledged explicitly, never by resetting the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activity]);

  const validTicket =
    !draft.ticketDetails || ticketInputSchema.safeParse(draft.ticketDetails).success;
  const validTravel =
    parseTravelTime(draft.travelMinutes ?? '', draft.travelMode ?? 'other') !== undefined;
  const handleSubmit = async () => {
    if (!validTicket) return;
    const [payload] = draftsToPayload([draft]); // 沒填標題會被濾掉 → undefined
    if (!payload || !validTime || !validTravel || datesChanged) return;
    setLoading(true);
    try {
      await onSubmit(payload);
      onClose();
    } catch {
      // 由父層處理錯誤 toast
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && onClose()}>
      <DialogContent
        className="flex max-h-[90dvh] flex-col gap-2 overflow-y-auto p-3 sm:max-w-[560px] sm:gap-4 sm:p-6"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className="pr-12 text-left">
          <DialogTitle>
            {activity
              ? dayNumber
                ? t('editInDay', { dayNumber })
                : t('edit')
              : dayNumber
                ? t('addToDay', { dayNumber })
                : t('add')}
          </DialogTitle>
        </DialogHeader>

        <div className="min-h-16 flex-1 overflow-y-auto p-1">
          {datesChanged && (
            <div className="mb-3 space-y-2">
              <p role="alert" className="text-sm text-destructive">
                {tTarget('errors.datesChanged')}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={loading || !validTime}
                onClick={() => {
                  setBasis({ date, dayNumber, endDate });
                  setTimeRevision((revision) => revision + 1);
                }}
              >
                {tTarget('confirmDates')}
              </Button>
            </div>
          )}
          <ActivityCard
            key={draft.key}
            timeRevision={timeRevision}
            date={basis.date}
            dayNumber={basis.dayNumber}
            endDate={basis.endDate}
            onValidityChange={setValidTime}
            tripId={tripId}
            activity={draft}
            onChange={(fields) => setDraft((prev) => ({ ...prev, ...fields }))}
          />
        </div>

        <DialogFooter className="flex-col gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            {tCommon('cancel')}
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={
              loading ||
              !draft.title.trim() ||
              !validTicket ||
              !validTime ||
              !validTravel ||
              datesChanged
            }
          >
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {tCommon('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
