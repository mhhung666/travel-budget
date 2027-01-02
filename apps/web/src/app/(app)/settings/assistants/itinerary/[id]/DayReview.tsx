'use client';
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { TravelTimeReview } from './TravelTimeReview';
import { ActivityPlaceReview, type ActivityPlaces } from './ActivityPlaceReview';
import { itineraryActivityTiming, type TravelTime } from '@travel-budget/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DraftAttachmentList } from '@/components/settings/DraftAttachmentList';
import type { AttachmentPreview } from '@/lib/mcp/attachmentSchemas';
import type { DayProposal } from '@/lib/mcp/itineraryProposal';

type Timing = {
  travelTime?: TravelTime;
  time?: string | null;
  endTime?: string | null;
  endDayOffset?: number | null;
};
export type Feedback =
  'unknown' | 'missingDraft' | 'overlap' | 'invalidDay' | 'routeInvalid' | null;

function ends(date: string, item: Timing) {
  return (
    itineraryActivityTiming({
      startDate: date,
      dayNumber: 1,
      time: item.time ?? null,
      endTime: item.endTime ?? null,
      endDayOffset: item.endDayOffset,
    }).endDate ?? ''
  );
}

export function DayReview({
  proposal,
  original,
  attachments = [],
  places = {},
  overlap,
  decide,
}: {
  proposal: DayProposal;
  original?: Timing & { title: string };
  attachments?: readonly AttachmentPreview[];
  places?: ActivityPlaces;
  overlap: boolean;
  decide: (previous: Feedback, form: FormData) => Promise<Feedback>;
}) {
  const attachmentsById = new Map(attachments.map((item) => [item.uploadId, item]));
  const t = useTranslations('assistants');
  const trip = useTranslations('itinerary');
  const [feedback, submit, pending] = useActionState(decide, null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState(false);
  const items = proposal.kind === 'append' ? proposal.activities : [proposal];
  const field = (
    name: string,
    label: string,
    value: string,
    type = 'text',
    required = false,
    limit = 200
  ) => (
    <label className="block min-w-0 space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Input
        name={name}
        type={type}
        autoComplete={name.startsWith('confirmationCode:') ? 'off' : undefined}
        className="h-11 min-w-0 bg-background text-base"
        maxLength={type === 'text' ? limit : undefined}
        required={required}
        value={edits[name] ?? value}
        readOnly={pending}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
        onChange={(e) => {
          setEdits({ ...edits, [name]: e.target.value });
          setAccepted(false);
        }}
      />
    </label>
  );
  if (feedback === 'unknown' || feedback === 'missingDraft')
    return (
      <div className="mt-4 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <form action={submit} className="mt-4 space-y-4">
      {proposal.kind === 'append' &&
        !proposal.expectedDay &&
        field('dayTitle:0', trip('dayTitle'), proposal.dayTitle ?? '', 'text', true)}
      {original && (
        <div className="rounded-lg bg-muted p-3">
          <p className="break-words font-medium">{original.title}</p>
          <TravelTimeReview estimate={original.travelTime} />
          <p className="mt-1 text-sm text-muted-foreground">
            {t('original', {
              amount: [
                original.time || trip('timing.unknown'),
                original.endTime &&
                  [ends(proposal.date, original), original.endTime].filter(Boolean).join(' '),
              ]
                .filter(Boolean)
                .join(' – '),
            })}
          </p>
        </div>
      )}
      {items.map((item, i) => (
        <fieldset key={i} className="min-w-0 space-y-3 border-t pt-3">
          {'title' in item && (
            <>
              <legend className="pr-2 text-sm font-semibold">
                {i + 1} · {trip('activities.types.' + item.type)}
              </legend>
              <TravelTimeReview estimate={item.travelTime} />
              <div className="grid gap-3 sm:grid-cols-2">
                {field('title:' + i, trip('activities.title'), item.title, 'text', true)}
                {item.place ? (
                  <ActivityPlaceReview
                    origin={item.fromPlace ? (places[item.fromPlace.id] ?? null) : undefined}
                    point={places[item.place.id]}
                  />
                ) : (
                  field(
                    'location:' + i,
                    trip('activities.locationName'),
                    item.locationName ?? '',
                    'text',
                    false,
                    300
                  )
                )}
              </div>
            </>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {field(
              'time:' + i,
              trip('timing.startTime'),
              item.time ?? '',
              'time',
              proposal.kind === 'reschedule'
            )}
            {field('endTime:' + i, trip('timing.endTime'), item.endTime ?? '', 'time')}
            <div className="col-span-2 sm:col-span-1">
              {field('endDate:' + i, trip('timing.endDate'), ends(proposal.date, item), 'date')}
            </div>
          </div>
          {'confirmationCode' in item &&
            item.confirmationCode !== undefined &&
            field(
              'confirmationCode:' + i,
              trip('activities.confirmationCodePlaceholder'),
              item.confirmationCode,
              'text',
              true
            )}
          {'uploadIds' in item && item.uploadIds && item.uploadIds.length > 0 && (
            <DraftAttachmentList
              compact
              attachments={item.uploadIds
                .map((id) => attachmentsById.get(id))
                .filter((a): a is AttachmentPreview => !!a)}
            />
          )}
        </fieldset>
      ))}
      <p className="text-xs text-muted-foreground">{t('timingHint')}</p>
      {(overlap || feedback === 'overlap') && (
        <label className="flex min-h-11 items-center gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
          <input
            type="checkbox"
            name="acceptOverlap"
            className="size-5 shrink-0 accent-primary"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          {t('overlap')}
        </label>
      )}
      {(feedback === 'invalidDay' || feedback === 'routeInvalid') && (
        <p role="alert" className="text-sm text-destructive">
          {t(feedback)}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        <Button
          type="submit"
          name="decision"
          value="discard"
          formNoValidate
          variant="outline"
          disabled={pending}
        >
          {t('discardDay')}
        </Button>
        <Button type="submit" name="decision" value="apply" disabled={pending}>
          {t('applyDay')}
        </Button>
      </div>
    </form>
  );
}
