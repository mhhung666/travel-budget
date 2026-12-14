'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { tripReview } from '@/lib/mcp/tripDrafts';

export type ReviewFeedback = 'unknown' | 'missingDraft' | 'trip.invalid' | null;
type Review = NonNullable<Awaited<ReturnType<typeof tripReview>>>;

export function TripReviewForm({
  before,
  next,
  keys,
  baseCurrency,
  decide,
}: Pick<Review, 'before' | 'next' | 'keys' | 'baseCurrency'> & {
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const t = useTranslations('assistants');
  const [feedback, submit, pending] = useActionState(decide, null);
  const [values, setValues] = useState(next);
  const valid =
    !!values.name.trim() &&
    (!values.startDate || !values.endDate || values.startDate <= values.endDate);
  const pin = (v: Review['next']['destination']) =>
    v ? v.name + ' · ' + v.displayName + ' (' + v.lat + ', ' + v.lon + ')' : t('trip.empty');
  if (feedback === 'unknown' || feedback === 'missingDraft')
    return (
      <div className="mt-5 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <form action={submit} className="mt-5 space-y-4">
      <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-sm">
        <span>{t('trip.currency')}</span>
        <strong>{baseCurrency}</strong>
      </div>
      {(['name', 'description', 'startDate', 'endDate'] as const).map((key) => {
        const editable = keys.includes(key);
        const date = key === 'startDate' || key === 'endDate';
        const attrs = {
          id: 'trip-' + key,
          name: key,
          value: values[key] ?? '',
          disabled: pending,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            setValues({ ...values, [key]: date && !e.target.value ? null : e.target.value }),
        };
        if (!editable && !date) return null;
        return (
          <div key={key} className="space-y-1.5 text-sm">
            {editable ? (
              <label className="font-medium" htmlFor={attrs.id}>
                {t('trip.' + key)}
              </label>
            ) : (
              <span className="font-medium">{t('trip.' + key)}</span>
            )}
            {before && editable && (
              <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
                {t('trip.previous')} <bdi>{before[key] || t('trip.empty')}</bdi>
              </p>
            )}
            {!editable ? (
              <p>{next[key] || t('trip.empty')}</p>
            ) : key === 'description' ? (
              <Textarea {...attrs} maxLength={2000} rows={3} />
            ) : (
              <Input
                {...attrs}
                type={date ? 'date' : 'text'}
                maxLength={date ? undefined : 100}
                required={!date}
              />
            )}
          </div>
        );
      })}
      {keys.includes('destination') && (before || next.destination) && (
        <div className="space-y-1 break-words text-sm">
          <p className="font-medium">{t('trip.destination')}</p>
          {before && (
            <p className="text-xs text-muted-foreground">
              {t('trip.previous')} <bdi>{pin(before.destination)}</bdi>
            </p>
          )}
          <p>
            <bdi>{pin(next.destination)}</bdi>
          </p>
        </div>
      )}
      {before && before.startDate !== values.startDate && (
        <p className="rounded-lg border p-3 text-sm">{t('trip.dateHint')}</p>
      )}
      {(!valid || feedback === 'trip.invalid') && (
        <p role="alert" className="text-sm text-destructive">
          {t('trip.invalid')}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="submit"
          variant="outline"
          name="decision"
          value="discard"
          formNoValidate
          disabled={pending}
        >
          {t('discard')}
        </Button>
        <Button type="submit" name="decision" value="apply" disabled={!valid || pending}>
          {t(before ? 'trip.update' : 'trip.create')}
        </Button>
      </div>
    </form>
  );
}
