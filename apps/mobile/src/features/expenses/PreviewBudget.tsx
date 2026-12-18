import { budgetAfterEntry } from '@travel-budget/companion';
import { baseCurrency } from '@/api/ledger';
import { Notice } from '@/components/ui';
import { formatIcuMessage } from '@/i18n/icu';
import { journeyEntryMessages } from '@/i18n/journeyEntryMessages';
import { usePersonalBudget } from '@/features/trips/usePersonalBudget';
import type { NewExpenseEntryController } from './useNewExpenseEntryController';

export function PreviewBudget({ entry }: { entry: NewExpenseEntryController }) {
  const { current, f, userId, scope, tripId, options, online, localOnly } = entry;
  const enabled = !!userId && scope?.accountId === userId && !!current && online && !localOnly;
  const budget = usePersonalBudget(
    enabled ? { tripId, currency: baseCurrency(options), version: 'entry-preview' } : null,
    new Date()
  );
  if (!enabled || !current || !budget || !options.members.some((m) => m.id === userId)) return null;
  const share = current.splits.find((s) => s.userId === userId)?.shareAmount ?? 0;
  const remaining = budgetAfterEntry(budget.total, budget.spent, share);
  if (remaining === null) return null;
  const text = journeyEntryMessages[f.locale];
  return (
    <Notice tone={remaining < 0 ? 'warning' : 'success'}>
      {formatIcuMessage(f.locale, remaining < 0 ? text.over : text.remaining, {
        share: f.money(share),
        amount: f.money(Math.abs(remaining)),
      })}
    </Notice>
  );
}
