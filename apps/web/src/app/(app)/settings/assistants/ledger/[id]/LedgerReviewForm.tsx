'use client';
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { expenseCategories, expenseSplitModeSchema } from '@travel-budget/contracts';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  expensePreview,
  parseEdit,
  type Participant,
  type Proposal,
} from '@/lib/mcp/ledgerProposal';

export type ReviewFeedback = 'unknown' | 'missingDraft' | 'invalidLedger' | null;
const selectStyle = 'block w-full min-w-0 rounded-md border bg-background px-3 h-11 text-base';
const decimal = (s: string) => (/^\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN);

export function LedgerReviewForm({
  proposal,
  updating = false,
  members,
  decide,
}: {
  proposal: Proposal;
  updating?: boolean;
  members: Participant[];
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const [feedback, submit, pending] = useActionState(decide, null);
  const t = useTranslations('assistants');
  const e = useTranslations('expense');
  const category = useTranslations('category');
  const pay = useTranslations('settlement');
  const expense = 'payerId' in proposal ? proposal : null;
  const [amount, setAmount] = useState(String(proposal.amount));
  const [rate, setRate] = useState(String(expense?.exchangeRate ?? 1));
  const [description, setDescription] = useState(
    'payerId' in proposal ? proposal.description : (proposal.note ?? '')
  );
  const [payer, setPayer] = useState('payerId' in proposal ? proposal.payerId : proposal.fromId);
  const [recipient, setRecipient] = useState('toId' in proposal ? proposal.toId : '');
  const [date, setDate] = useState(expense?.date ?? '');
  const [group, setGroup] = useState<string>(expense?.category ?? 'other');
  const [mode, setMode] = useState(expense?.split.mode ?? 'equal');
  const [ids, setIds] = useState(() => expense?.memberIds.map((id) => id.toLowerCase()) ?? []);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      ids.map((id, i) => [
        id,
        expense && expense.split.mode !== 'equal' ? String(expense.split.values[i] ?? '') : '',
      ])
    )
  );
  const rawValues = ids.map((id) => (values[id] ? decimal(values[id]) : null));
  const edited = expense
    ? {
        ...expense,
        amount: decimal(amount),
        description,
        payerId: payer,
        date,
        category: group,
        exchangeRate: decimal(rate),
        memberIds: ids,
        split: mode === 'equal' ? { mode } : { mode, values: rawValues },
      }
    : { ...proposal, fromId: payer, toId: recipient, amount: decimal(amount), note: description };
  const parsed = parseEdit(proposal, edited);
  const preview = parsed && 'payerId' in parsed ? expensePreview(parsed, members) : null;
  const valid = !!parsed && (!expense || !!preview);
  const base = proposal.baseCurrency;
  const name = (m: Participant) =>
    m.displayName + ' · ' + m.id.slice(-6) + (m.isVirtual ? ' (' + t('virtual') + ')' : '');
  const choose = (label: string, id: string, change: (id: string) => void) => (
    <label className="block min-w-0 space-y-1">
      {label}
      <select className={selectStyle} value={id} onChange={(event) => change(event.target.value)}>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {name(m)}
          </option>
        ))}
      </select>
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
    <form
      action={submit}
      className="mt-5 space-y-4 text-sm"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement)
          event.preventDefault();
      }}
    >
      <input type="hidden" name="proposal" value={valid ? JSON.stringify(parsed) : ''} />
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        <label className="block space-y-1">
          {expense ? e('form.description') : pay('noteLabel')}
          <Input
            className="h-11 text-base"
            maxLength={200}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block min-w-0 space-y-1">
            {e('form.amount')} ({expense?.currency ?? base})
            <Input
              className="h-11 text-base"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          {expense && expense.currency !== base && (
            <label className="block min-w-0 space-y-1">
              {e('form.exchangeRate')} ({base})
              <Input
                className="h-11 text-base"
                inputMode="decimal"
                value={rate}
                onChange={(event) => setRate(event.target.value)}
              />
            </label>
          )}
          {choose(pay('payer'), payer, setPayer)}
          {!expense && choose(pay('payee'), recipient, setRecipient)}
          {expense && (
            <>
              <label className="block min-w-0 space-y-1">
                {e('form.date')}
                <Input
                  className="h-11 text-base"
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </label>
              <label className="block min-w-0 space-y-1">
                {e('form.category')}
                <select
                  className={selectStyle}
                  value={group}
                  onChange={(event) => setGroup(event.target.value)}
                >
                  {expenseCategories.map((key) => (
                    <option key={key} value={key}>
                      {category(key)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        {expense && (
          <section className="rounded-xl border px-3 py-2">
            <label className="block space-y-1">
              {e('form.splitWith')}
              <select
                className={selectStyle}
                value={mode}
                onChange={(event) => {
                  setMode(expenseSplitModeSchema.parse(event.target.value));
                  setValues({});
                }}
              >
                {expenseSplitModeSchema.options.map((key) => (
                  <option key={key} value={key}>
                    {e('split.' + key)}
                    {key === 'amount' ? ' (' + expense.currency + ')' : ''}
                  </option>
                ))}
              </select>
            </label>
            {mode !== 'equal' && (
              <p className="my-2 text-xs text-muted-foreground">{t('blankSplit')}</p>
            )}
            <div className="mt-2 divide-y">
              {members.map((m) => {
                const checked = ids.includes(m.id);
                const share = preview?.shares.find((s) => s.id === m.id);
                return (
                  <div key={m.id} className="flex min-h-12 flex-wrap items-center gap-2 py-2">
                    <label className="flex min-h-10 min-w-24 flex-1 items-center gap-2 break-all">
                      <input
                        className="size-5 shrink-0 accent-primary"
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setIds(checked ? ids.filter((id) => id !== m.id) : [...ids, m.id])
                        }
                      />
                      {name(m)}
                    </label>
                    {checked && mode !== 'equal' && (
                      <Input
                        className="h-11 w-24 text-base"
                        aria-label={name(m) + ' ' + e('split.' + mode)}
                        inputMode="decimal"
                        value={values[m.id] ?? ''}
                        onChange={(event) => setValues({ ...values, [m.id]: event.target.value })}
                      />
                    )}
                    {share && (
                      <span className="ml-auto text-right tabular-nums">
                        {base} {share.amount.toFixed(2)}
                        {base !== expense.currency && (
                          <span className="block text-xs text-muted-foreground">
                            {expense.currency} {share.original.toFixed(2)}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {valid && parsed ? (
          <p className="flex flex-wrap justify-between gap-2 rounded-xl bg-muted p-3 font-semibold">
            <span>{expense ? e('form.convertedAmount') : pay('recordPayment')}</span>
            <span className="tabular-nums">
              {base} {(preview?.total ?? parsed.amount).toFixed(2)}
            </span>
          </p>
        ) : (
          <p role="alert" className="text-destructive">
            {t('invalidLedger')}
          </p>
        )}
      </fieldset>
      {valid && feedback === 'invalidLedger' && (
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
          disabled={pending}
          formNoValidate
        >
          {t('discard')}
        </Button>
        <Button type="submit" name="decision" value="apply" disabled={!valid || pending}>
          {t(updating ? 'applyExpenseUpdate' : expense ? 'applyExpense' : 'applyRepayment')}
        </Button>
      </div>
    </form>
  );
}
