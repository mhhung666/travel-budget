'use client';
import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatLedgerAmount, MAX_EXPENSE_AMOUNT } from '@travel-budget/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { budgetChanges } from '@/lib/mcp/budgetDrafts';

export type ReviewFeedback = 'missingDraft' | 'invalidAmount' | 'unknown' | null;
export function BudgetReviewForm({
  changes,
  currency,
  decide,
}: {
  changes: ReturnType<typeof budgetChanges>;
  currency: string;
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const t = useTranslations('assistants');
  const category = useTranslations('category');
  const locale = useLocale();
  const [amounts, setAmounts] = useState(() =>
    Object.fromEntries(changes.map((c) => [c.field, String(c.to)]))
  );
  const [feedback, submit, pending] = useActionState(decide, null);
  if (feedback === 'missingDraft' || feedback === 'unknown')
    return (
      <div className="mt-6 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <form action={submit} className="mt-5">
      <div className="divide-y border-y">
        {changes.map(({ field, from, to }) => (
          <div key={field} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div>
              <label htmlFor={'draft-' + field} className="font-medium">
                {field === 'total' ? t('total') : category(field)}
              </label>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('original', {
                  amount: from === null ? t('unset') : formatLedgerAmount(from, currency, locale),
                })}
              </p>
              {amounts[field] !== String(to) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('suggested', { amount: formatLedgerAmount(to, currency, locale) })}
                </p>
              )}
            </div>
            <Input
              id={'draft-' + field}
              name={'amount:' + field}
              inputMode="decimal"
              type="number"
              step="0.01"
              min="0.01"
              max={MAX_EXPENSE_AMOUNT}
              required
              readOnly={pending}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
              className="h-11 w-40 text-right text-base tabular-nums"
              value={amounts[field]}
              onChange={(e) => setAmounts({ ...amounts, [field]: e.target.value })}
            />
          </div>
        ))}
      </div>
      {feedback && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t(feedback)}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <Button
          type="submit"
          name="decision"
          value="discard"
          formNoValidate
          variant="outline"
          disabled={pending}
        >
          {t('discard')}
        </Button>
        <Button type="submit" name="decision" value="apply" disabled={pending}>
          {t('apply')}
        </Button>
      </div>
    </form>
  );
}
