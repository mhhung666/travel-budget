'use client';
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { expenseCategories } from '@travel-budget/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ExpenseChange } from '@/lib/mcp/expenseChanges';
import type { ReviewFeedback } from './LedgerReviewForm';

export function ExpenseChangeForm({
  proposal,
  decide,
}: {
  proposal: ExpenseChange;
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const t = useTranslations('assistants');
  const e = useTranslations('expense');
  const category = useTranslations('category');
  const [feedback, submit, pending] = useActionState(decide, null);
  const [accepted, setAccepted] = useState(false);
  const change = 'changes' in proposal ? proposal.changes : null;
  const receiptsOnly = 'uploadIds' in proposal;
  const [description, setDescription] = useState(change?.description);
  const [date, setDate] = useState(change?.date);
  const [group, setGroup] = useState<string | undefined>(change?.category);
  if (feedback === 'missingDraft' || feedback === 'unknown')
    return (
      <div className="mt-4 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );
  return (
    <form action={submit} className="mt-4 space-y-4 text-sm">
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        {change ? (
          <>
            <input
              name="proposal"
              type="hidden"
              value={JSON.stringify({ description, date, category: group })}
            />
            {description !== undefined && (
              <label className="block space-y-1">
                {e('form.description')}
                <Input
                  className="h-11 text-base"
                  required
                  maxLength={200}
                  value={description}
                  onChange={(ev) => setDescription(ev.target.value)}
                />
              </label>
            )}
            {date !== undefined && (
              <label className="block space-y-1">
                {e('form.date')}
                <Input
                  className="h-11 text-base"
                  type="date"
                  required
                  value={date}
                  onChange={(ev) => setDate(ev.target.value)}
                />
              </label>
            )}
            {group !== undefined && (
              <label className="block space-y-1">
                {e('form.category')}
                <select
                  className="block h-11 w-full rounded-md border bg-background px-3 text-base"
                  value={group}
                  onChange={(ev) => setGroup(ev.target.value)}
                >
                  {expenseCategories.map((key) => (
                    <option key={key} value={key}>
                      {category(key)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        ) : receiptsOnly ? null : (
          <label className="flex items-start gap-2 rounded-xl border border-destructive/40 p-3 text-destructive">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              name="acceptDeletion"
              required
              checked={accepted}
              onChange={(ev) => setAccepted(ev.target.checked)}
            />
            {t('acceptExpenseDelete')}
          </label>
        )}
      </fieldset>
      {feedback && (
        <p role="alert" className="text-destructive">
          {t(feedback)}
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
        <Button
          type="submit"
          variant={change || receiptsOnly ? 'default' : 'destructive'}
          name="decision"
          value="apply"
          disabled={pending || (!change && !receiptsOnly && !accepted)}
        >
          {t(
            receiptsOnly
              ? 'applyExpenseReceipts'
              : change
                ? 'applyExpenseUpdate'
                : 'applyExpenseDelete'
          )}
        </Button>
      </div>
    </form>
  );
}
