'use client';

import { useRef, type ReactNode } from 'react';
import { ChevronRight, Ticket } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ScrollEndHint } from '@/components/common/ScrollEndHint';
import { TicketSummary } from '@/components/trips/TicketSummary';
import { TicketThumb } from '../ReceiptAttachments';
import { activityLocationName } from '@/lib/places/labels';
import type { activityTimingText } from '@/lib/activityTiming';
import type { Activity } from '@/types';

export function ActivityDetails({
  activity,
  tripId,
  dayNumber,
  date,
  timing,
  onActions,
  children,
}: {
  activity: Activity;
  tripId: string;
  dayNumber: number;
  date?: string | null;
  timing: Pick<ReturnType<typeof activityTimingText>, 'startSummary' | 'endSummary'>;
  onActions?: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('itinerary.activities');
  const travel = useTranslations('travelTime');
  const wallet = useTranslations('ticketWallet');
  const locale = useLocale();
  const location = activityLocationName(activity, locale);
  const details = activity.ticket_details;
  // Android dispatches contextmenu while the finger is down. Some touch
  // browsers send only a click on release. Scrolling cancels the pointer.
  const touchStart = useRef<number | null>(null);
  const openedMenu = useRef(false);
  return (
    <Dialog>
      <DialogTrigger asChild>
        {/* Stretch the native button over the row, beneath its separate actions. */}
        <button
          type="button"
          aria-label={t('viewActivity', { title: activity.title })}
          onPointerDown={(event) => {
            openedMenu.current = false;
            touchStart.current = event.pointerType === 'touch' ? event.timeStamp : null;
          }}
          onPointerCancel={() => {
            touchStart.current = null;
          }}
          onContextMenu={(event) => {
            if (!onActions) return;
            event.preventDefault();
            openedMenu.current = true;
            onActions();
          }}
          onClick={(event) => {
            const start = touchStart.current;
            touchStart.current = null;
            if (!onActions || event.detail === 0) return;
            if (openedMenu.current) event.preventDefault();
            else if (start !== null && event.timeStamp - start >= 500) {
              event.preventDefault();
              onActions();
            }
          }}
          className="max-w-full select-none text-left font-medium hover:underline focus-visible:outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {children}
          <ChevronRight
            aria-hidden
            className="ml-1 inline-block size-4 align-text-bottom text-muted-foreground"
          />
          {details && (
            <span className="mt-1 block text-xs font-medium text-primary">
              <Ticket aria-hidden className="mr-1 inline-block size-3.5 align-text-bottom" />
              {t('viewTicketDetails')}
            </span>
          )}
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 [overflow-wrap:anywhere]">
        <DialogHeader className="border-b py-4 pl-4 pr-14 text-left">
          <DialogTitle>{t('activityDetails')}</DialogTitle>
        </DialogHeader>
        <div
          role="region"
          aria-label={activity.title}
          tabIndex={0}
          className="min-h-0 overflow-y-auto p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="space-y-4">
            <div>
              <h3 className="text-lg font-semibold">{activity.title}</h3>
              <DialogDescription className="mt-1 tabular-nums">
                {t('types.' + activity.type)}
                <span className="block">{timing.startSummary}</span>
                {timing.endSummary && <span className="block">{timing.endSummary}</span>}
              </DialogDescription>
            </div>
            {location && (
              <div>
                <h4 className="text-sm font-medium text-muted-foreground">{t('locationLabel')}</h4>
                <p>{location}</p>
                {activity.from_location?.display_name && (
                  <p className="text-sm text-muted-foreground">
                    {t('routeFrom')} · {activity.from_location.display_name}
                  </p>
                )}
                {activity.location?.display_name && activity.location.display_name !== location && (
                  <p className="text-sm text-muted-foreground">
                    {activity.from_location && t('routeTo') + ' · '}
                    {activity.location.display_name}
                  </p>
                )}
              </div>
            )}
            {activity.travel_time && (
              <div>
                <h4 className="text-sm font-medium text-muted-foreground">{travel('heading')}</h4>
                <p>
                  {travel(activity.travel_time.mode)} ·{' '}
                  {travel('minutes', { minutes: activity.travel_time.minutes })}
                </p>
              </div>
            )}
            {activity.note && (
              <div>
                <h4 className="text-sm font-medium text-muted-foreground">{t('note')}</h4>
                <p className="select-text whitespace-pre-wrap">{activity.note}</p>
              </div>
            )}
            {details && (
              <div className="overflow-hidden rounded-xl border bg-card">
                <TicketSummary
                  tripId={tripId}
                  dayLabel={date ?? wallet('day', { day: dayNumber })}
                  ticket={{
                    activityId: activity.id,
                    title: activity.title,
                    type: activity.type,
                    time: activity.time,
                    endTime: activity.end_time,
                    endDayOffset: activity.end_day_offset,
                    locationName: location,
                    date: date ?? null,
                    dayNumber,
                    ticketDetails: details,
                    confirmationCode: activity.confirmation_code,
                    // The member-only attachment viewer below signs each file on demand.
                    files: [],
                  }}
                />
              </div>
            )}
            {activity.confirmation_code && (
              <div>
                <h4 className="text-sm font-medium text-muted-foreground">
                  {t('confirmationCode')}
                </h4>
                <p className="select-all font-mono text-xl font-semibold">
                  {activity.confirmation_code}
                </p>
              </div>
            )}
            {activity.attachments.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm font-medium">{t('tickets')}</h4>
                <div className="flex flex-wrap gap-2">
                  {activity.attachments.map((file) => (
                    <TicketThumb key={file.key} tripId={tripId} attachment={file} />
                  ))}
                </div>
              </div>
            )}
          </div>
          <ScrollEndHint />
        </div>
      </DialogContent>
    </Dialog>
  );
}
