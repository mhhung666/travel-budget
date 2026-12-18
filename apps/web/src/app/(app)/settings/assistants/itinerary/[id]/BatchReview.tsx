'use client';
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { TravelTimeReview } from './TravelTimeReview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DraftAttachmentList } from '@/components/settings/DraftAttachmentList';
import type { AttachmentPreview } from '@/lib/mcp/attachmentSchemas';
import type { EditDay, EditLabel } from '@/lib/mcp/itineraryEdits';
import type { Feedback } from './DayReview';

export function BatchReview({
  edits,
  labels,
  attachments = [],
  overlap,
  decide,
}: {
  edits: EditDay[];
  labels: EditLabel[];
  attachments?: readonly AttachmentPreview[];
  overlap: boolean;
  decide: (previous: Feedback, form: FormData) => Promise<Feedback>;
}) {
  const attachmentsById = new Map(attachments.map((item) => [item.uploadId, item]));
  const t = useTranslations('assistants');
  const trip = useTranslations('itinerary');
  const [feedback, submit, pending] = useActionState(decide, null);
  const [text, setText] = useState<Record<string, string>>({});
  const deletion = edits.some((day) => day.changes.some((c) => c.kind === 'delete'));
  const label = (id: string) => {
    const a = labels.find((a) => a.id === id);
    return [a?.time, a?.title, '#' + id.slice(-6)].filter(Boolean).join(' · ');
  };
  const field = (name: string, caption: string, value: string, limit: number, required = false) => {
    const props = {
      name,
      value: text[name] ?? value,
      required,
      maxLength: limit,
      readOnly: pending,
    };
    return (
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{caption}</span>
        {limit > 300 ? (
          <textarea
            {...props}
            rows={3}
            className="block w-full rounded-lg border bg-background p-2 text-base"
            onChange={(e) => setText({ ...text, [name]: e.target.value })}
          />
        ) : (
          <Input
            {...props}
            className="h-11 bg-background text-base"
            onChange={(e) => setText({ ...text, [name]: e.target.value })}
          />
        )}
      </label>
    );
  };
  if (feedback === 'unknown' || feedback === 'missingDraft')
    return (
      <div role="alert" className="space-y-3 py-4">
        <p>{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <form className="mt-4 space-y-5" action={submit}>
      {edits.map((day, i) => (
        <fieldset key={day.date} className="min-w-0 space-y-3 border-t pt-3">
          <legend className="pr-2 text-sm font-semibold">{day.date}</legend>
          {day.dayTitle !== undefined &&
            field('dayTitle:' + i, trip('dayTitle'), day.dayTitle, 200, true)}
          {edits.flatMap((from) =>
            from.changes.map((c) =>
              c.kind === 'update' && c.toDate === day.date ? (
                <p key={c.activityId} className="break-words text-sm">
                  {from.date} → {label(c.activityId)}
                </p>
              ) : null
            )
          )}
          {day.changes.map((item, j) => {
            const suffix = ':' + i + ':' + j;
            if (item.kind === 'delete')
              return (
                <div
                  key={j}
                  className="break-words rounded-lg border border-destructive/40 p-3 text-sm font-medium text-destructive"
                >
                  {t('removeActivity')} · {label(item.activityId)}
                </div>
              );
            return (
              <div key={j} className="space-y-2 break-words rounded-xl bg-muted/60 p-3 text-sm">
                <p className="font-medium">
                  {item.kind === 'add' ? trip('activities.add') : label(item.activityId)}{' '}
                  {item.kind === 'update' && item.toDate ? ' → ' + item.toDate : ''}
                </p>
                {item.type && (
                  <p>
                    {trip('activities.typeLabel')} · {trip('activities.types.' + item.type)}
                  </p>
                )}
                {item.title !== undefined &&
                  field('title' + suffix, trip('activities.title'), item.title, 200, true)}
                {item.locationName !== undefined &&
                  field('locationName' + suffix, t('replaceLocation'), item.locationName, 300)}
                {item.note !== undefined &&
                  field('note' + suffix, t('replaceNote'), item.note, 5000)}
                <TravelTimeReview
                  previous={
                    item.kind === 'update'
                      ? labels.find((a) => a.id === item.activityId)?.travelTime
                      : undefined
                  }
                  estimate={item.travelTime}
                />
                {item.time !== undefined && (
                  <p>
                    {trip('timing.startTime')} · {item.time ?? t('unset')}
                  </p>
                )}
                {item.endTime !== undefined && (
                  <p>
                    {trip('timing.endTime')} · {item.endTime ?? t('unset')}
                  </p>
                )}
                {item.endDayOffset !== undefined && (
                  <p>
                    {t('offsetDays')} · {item.endDayOffset ?? t('unset')}
                  </p>
                )}
                {item.uploadIds && item.uploadIds.length > 0 && (
                  <DraftAttachmentList
                    compact
                    attachments={item.uploadIds
                      .map((id) => attachmentsById.get(id))
                      .filter((a): a is AttachmentPreview => !!a)}
                  />
                )}
              </div>
            );
          })}
          {day.order && (
            <div className="text-sm">
              <p className="font-semibold">{t('activityOrder')}</p>
              <ol className="list-decimal space-y-1 pl-5">
                {day.order.map((id) => (
                  <li key={id} className="break-words">
                    {label(id)}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </fieldset>
      ))}
      {deletion && (
        <label className="flex items-start gap-2 rounded-lg border border-destructive/40 p-3 text-sm font-medium text-destructive">
          <input
            name="acceptDeletion"
            type="checkbox"
            required
            className="mt-0.5 size-4 shrink-0"
          />
          {t('acceptDeletion')}
        </label>
      )}
      {(overlap || feedback === 'overlap') && (
        <label className="flex items-start gap-2 text-sm">
          <input name="acceptOverlap" type="checkbox" required className="mt-0.5 size-4 shrink-0" />
          {t('overlap')}
        </label>
      )}
      {feedback === 'invalidDay' && <p role="alert">{t(feedback)}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <Button
          type="submit"
          name="decision"
          value="discard"
          variant="outline"
          disabled={pending}
          formNoValidate
        >
          {t('discardBatch')}
        </Button>
        <Button
          type="submit"
          name="decision"
          value="apply"
          variant={deletion ? 'destructive' : 'default'}
          disabled={pending}
        >
          {t('applyBatch')}
        </Button>
      </div>
    </form>
  );
}
