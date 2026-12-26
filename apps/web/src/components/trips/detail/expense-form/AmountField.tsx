'use client';

import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import {
  entryAmount,
  entryOperators,
  hasCalculation,
  insertOperation,
  normalizeCalculation,
} from '@travel-budget/companion';
import { CURRENCY_OPTIONS } from './currencies';

interface AmountFieldProps {
  amount: string;
  currency: string;
  onAmountChange: (value: string) => void;
  onCurrencyChange: (currency: string) => void;
  /** 依旅程設定限制幣別。僅有一種時說明如何增選。 */
  currencyOptions?: string[];
  preparing?: boolean;
  emptyHint?: string;
  amountError?: string;
}

/**
 * 金額 Hero 區：大字數字輸入（自動聚焦、數字鍵盤）＋幣別。
 * 幣別留在金額旁而不收進進階——旅途中記外幣是本 App 的核心場景，一鍵可及。
 */
export function AmountField({
  amount,
  currency,
  onAmountChange,
  onCurrencyChange,
  currencyOptions,
  preparing,
  emptyHint,
  amountError,
}: AmountFieldProps) {
  const t = useTranslations('expense.form');
  const hintId = useId();
  const [showHint, setShowHint] = useState(false);
  const calc = useTranslations('journeyEntry');
  const field = useRef<HTMLInputElement>(null);
  const formula = hasCalculation(amount);
  const result = entryAmount(amount);
  const issue =
    amountError || (!result && /^\d*\.\d{3,}$/.test(amount.trim()) && t('amountPrecision'));
  const update = (text: string, caret: number) => {
    field.current?.focus();
    onAmountChange(text);
    requestAnimationFrame(() => field.current?.setSelectionRange(caret, caret));
  };
  const insert = (op: string) => {
    const input = field.current;
    const start = input?.selectionStart ?? amount.length;
    const next = insertOperation(amount, op, start, input?.selectionEnd ?? start);
    update(next.text, next.caret);
  };
  const options = currencyOptions ?? CURRENCY_OPTIONS.map((c) => c.code);
  return (
    <div className="rounded-xl border bg-muted/50 px-[min(1rem,4vw)] py-1">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="expense-amount" className="sr-only">
          {t('amount')}
        </Label>
        <Input
          id="expense-amount"
          ref={field}
          aria-describedby="expense-calculation"
          aria-invalid={!!issue}
          aria-label={t('amount')}
          placeholder="0"
          value={amount}
          onChange={(event) => onAmountChange(normalizeCalculation(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === '=') {
              event.preventDefault();
              if (result && formula) update(result, result.length);
            }
          }}
          required
          type="text"
          inputMode="decimal"
          autoComplete="off"
          style={
            amount.length > 8 ? { fontSize: amount.length > 13 ? '1.125rem' : '1.5rem' } : undefined
          }
          className="h-16 min-w-0 flex-[1_1_7rem] border-none bg-transparent px-0 text-4xl md:text-4xl font-bold tabular-nums shadow-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          autoFocus
        />
        {preparing ? (
          <span className="ml-auto px-2 text-lg text-muted-foreground">{currency}</span>
        ) : options.length === 1 ? (
          <button
            type="button"
            aria-expanded={showHint}
            aria-controls={hintId}
            className="ml-auto flex min-h-11 items-center gap-1 rounded-lg px-2 text-lg font-medium hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setShowHint(!showHint)}
          >
            <span className="sr-only">{t('currency')} </span>
            {currency}
            <Info aria-hidden className="size-4 text-muted-foreground" />
          </button>
        ) : (
          <Select value={currency} onValueChange={onCurrencyChange}>
            <SelectTrigger
              aria-label={t('currency')}
              className="ml-auto h-auto w-auto max-w-full shrink-0 gap-2 bg-background px-3 text-lg font-medium"
            >
              <SelectValue placeholder={t('currency')} />
            </SelectTrigger>
            <SelectContent>
              {options.map((code) => (
                <SelectItem key={code} value={code} className="min-h-11">
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {!preparing && options.length === 1 && (
        <p hidden={!showHint} id={hintId} className="mb-2 text-sm text-muted-foreground">
          {t('singleCurrencyHint')}
        </p>
      )}
      <div className="grid grid-cols-5 border-t py-0.5 text-xl tabular-nums">
        {Object.entries(entryOperators).map(([key, op]) => (
          <button
            key={op}
            type="button"
            aria-label={calc(key as keyof typeof entryOperators)}
            className="min-h-11 rounded-lg hover:bg-background focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
            disabled={!amount}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => insert(op)}
          >
            {op}
          </button>
        ))}
        <button
          type="button"
          aria-label={calc('apply')}
          className="min-h-11 rounded-lg bg-primary/10 font-bold text-primary focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
          disabled={!result || !formula}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => result && update(result, result.length)}
        >
          =
        </button>
      </div>
      <div id="expense-calculation" aria-live="polite">
        {issue ? (
          <p className="pb-2 text-sm font-medium text-destructive-text">{issue}</p>
        ) : formula || (amount && !result) ? (
          <p
            className={
              result
                ? 'pb-2 text-right font-semibold tabular-nums'
                : 'pb-2 text-sm text-muted-foreground'
            }
          >
            {result
              ? `= ${result} ${currency}`
              : /[+−×÷]$/.test(amount)
                ? calc('hint')
                : calc('invalid')}
          </p>
        ) : !amount && emptyHint ? (
          <p className="pb-2 text-sm text-muted-foreground">{emptyHint}</p>
        ) : (
          <span className="sr-only">{calc('hint')}</span>
        )}
      </div>
    </div>
  );
}
