'use client';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';
import { SavedBudgetPace } from '@/components/trips/space/BudgetPacePanel';

import { useEffect, useRef, useState } from 'react';
import { isCentShare, MAX_EXPENSE_AMOUNT } from '@travel-budget/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronDown, Loader2, LockKeyhole, RotateCcw } from 'lucide-react';
import type { Budget } from '@/types';
import type { SetBudgetInput } from '@/lib/validation';
import { CategoryIcon, TravelIcon } from '@/components/TravelIcon';
import { CATEGORIES } from '@/constants/categories';
import { formatCurrency } from '@/constants/currencies';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

interface BudgetDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: SetBudgetInput) => Promise<void>;
  budget: Budget | null;
  revision?: string;
  legacyBudget?: Budget | null;
}

// A number input can turn an invalid paste into an empty string, which is a
// request to remove the limit. Keep the typed text until it passes validation.
function readAmount(value = '') {
  const text = value.trim();
  if (!text) return { amount: null, issue: null };
  const amount = Number(text.replaceAll(',', ''));
  if (amount > MAX_EXPENSE_AMOUNT) return { amount: null, issue: 'limit' };
  if (
    !/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(text) ||
    !isCentShare(amount)
  )
    return { amount: null, issue: 'invalid' };
  return { amount: amount || null, issue: null };
}

function BudgetAmountInput({
  id,
  issue,
  ...props
}: React.ComponentProps<typeof Input> & { id: string; issue: string | null }) {
  return (
    <>
      <Input
        {...props}
        id={id}
        type="text"
        inputMode="decimal"
        aria-invalid={!!issue}
        aria-describedby={issue ? id + '-error' : undefined}
        className={cn(
          props.className,
          issue && 'border-destructive focus-visible:ring-destructive'
        )}
      />
      {issue && (
        <p role="alert" id={id + '-error'} className="mt-1 text-sm text-destructive-text">
          {issue}
        </p>
      )}
    </>
  );
}

export default function BudgetDialog({
  open,
  onClose,
  onSubmit,
  budget,
  revision,
  legacyBudget = null,
}: BudgetDialogProps) {
  const baseCurrency = useLedgerCurrency();
  const t = useTranslations('budget');
  const tCategory = useTranslations('category');
  const tLedger = useTranslations('ledger');
  const tCommon = useTranslations('common');
  const locale = useLocale();

  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [total, setTotal] = useState('');
  const [categoryAmounts, setCategoryAmounts] = useState<Record<string, string>>({});
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const titleRef = useRef<HTMLHeadingElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) failureRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);
  const wasOpen = useRef(false);
  const capturedRevision = useRef(revision);
  useEffect(() => {
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opening) return;
    capturedRevision.current = revision;

    setTotal(budget?.total != null ? String(budget.total) : '');
    const map: Record<string, string> = {};
    for (const c of budget?.categories ?? []) {
      map[c.category] = String(c.amount);
    }
    setCategoryAmounts(map);
    setCategoriesOpen((budget?.categories.length ?? 0) > 0);
    setError('');
  }, [open, budget, revision]);

  const max = formatCurrency(MAX_EXPENSE_AMOUNT, baseCurrency, locale);
  const describe = (issue: string | null) =>
    issue === 'limit'
      ? t('dialog.amountLimit', { max })
      : issue
        ? t('dialog.invalidAmount', { max })
        : null;
  const { amount: totalAmount, issue: totalIssue } = readAmount(total);
  const fields = CATEGORIES.map(({ code }) => ({ code, ...readAmount(categoryAmounts[code]) }));
  const invalidCategory = fields.find((field) => field.issue);
  const invalid = !!(totalIssue || invalidCategory);
  const categories = fields.flatMap(({ code, amount }) =>
    amount === null ? [] : [{ category: code, amount }]
  );
  const activeCategoryCount = categories.length;
  const allocatedAmount = categories.reduce((sum, category) => sum + category.amount, 0);
  const allocationPercent =
    totalAmount && allocatedAmount > 0 ? Math.min((allocatedAmount / totalAmount) * 100, 100) : 0;
  const overAllocated = totalAmount !== null && allocatedAmount > totalAmount;
  const hasDraftValues = invalid || totalAmount !== null || activeCategoryCount > 0;

  const clearBudget = () => {
    setTotal('');
    setCategoryAmounts({});
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || invalid) return;
    setIsSaving(true);
    setError('');

    try {
      await onSubmit({
        base_currency: baseCurrency,
        expected_revision: capturedRevision.current,
        total: totalAmount,
        categories,
      });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : String(err);
      setError(
        code.replace(/^ledger\./, '') === 'VALIDATION_ERROR'
          ? t('dialog.invalidAmount', { max })
          : ledgerErrorMessage(code, tLedger, t('dialog.saveFailed'))
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && !isSaving && onClose()}>
      <DialogContent
        className="block max-h-[min(94dvh,760px)] overflow-y-auto overscroll-contain p-0 [overflow-wrap:anywhere] sm:max-w-[540px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          titleRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader className="gap-1 border-b bg-muted/30 px-[min(1.25rem,4vw)] py-4 text-left">
          <DialogTitle
            ref={titleRef}
            tabIndex={-1}
            className="text-balance pr-12 leading-snug outline-none"
          >
            {t('dialog.title')}
          </DialogTitle>
          <DialogDescription>{t('dialog.description')}</DialogDescription>
          <div className="flex items-center gap-1.5 text-xs text-[var(--ticket)]">
            <LockKeyhole className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{t('dialog.private')}</span>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4 px-[min(1.25rem,4vw)] py-4">
            {error && (
              <Alert ref={failureRef} variant="destructive">
                <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {legacyBudget && !budget && (
              <Alert className="bg-muted/30">
                <AlertTitle>{t('dialog.legacyTitle')}</AlertTitle>
                <AlertDescription>
                  {t('dialog.legacyDescription', {
                    amount:
                      legacyBudget.total != null
                        ? formatCurrency(legacyBudget.total, baseCurrency, locale)
                        : t('dialog.legacyCategoriesOnly'),
                  })}
                </AlertDescription>
              </Alert>
            )}

            {budget?.total != null && <SavedBudgetPace />}
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="budget-total" className="text-sm font-semibold">
                  {t('dialog.totalLabel')}
                </Label>
                <span className="text-sm font-medium text-muted-foreground">{baseCurrency}</span>
              </div>
              <div>
                <BudgetAmountInput
                  id="budget-total"
                  aria-description={baseCurrency}
                  issue={describe(totalIssue)}
                  value={total}
                  onChange={(e) => {
                    setError('');
                    setTotal(e.target.value);
                  }}
                  placeholder={t('dialog.totalPlaceholder')}
                  className="h-14 min-w-0 rounded-xl text-xl font-semibold tabular-nums"
                />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {t('dialog.totalHelp')}
              </p>
            </section>

            <Collapsible
              open={categoriesOpen}
              onOpenChange={setCategoriesOpen}
              className="overflow-hidden rounded-2xl border bg-card"
            >
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex min-h-16 w-full items-center gap-2 px-[min(1rem,3vw)] py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <TravelIcon name="stats" size={24} className="text-[var(--ticket)]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{t('dialog.categoriesTitle')}</span>
                      {activeCategoryCount > 0 && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-[var(--ticket)]">
                          {t('dialog.configured', { count: activeCategoryCount })}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {activeCategoryCount > 0
                        ? t('dialog.allocated', {
                            amount: formatCurrency(allocatedAmount, baseCurrency, locale),
                          })
                        : t('dialog.categoriesDescription')}
                    </p>
                    {!categoriesOpen && invalidCategory && (
                      <p role="alert" className="mt-1 text-sm text-destructive-text">
                        {tCategory(invalidCategory.code)} · {describe(invalidCategory.issue)}
                      </p>
                    )}
                  </div>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                      categoriesOpen && 'rotate-180'
                    )}
                    aria-hidden
                  />
                </button>
              </CollapsibleTrigger>

              <CollapsibleContent className="border-t">
                {(totalAmount !== null || allocatedAmount > 0) && (
                  <div className="border-b bg-muted/20 px-4 py-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">{t('dialog.allocatedLabel')}</span>
                      <span
                        className={cn(
                          'font-medium tabular-nums',
                          overAllocated && 'text-destructive-text'
                        )}
                      >
                        {formatCurrency(allocatedAmount, baseCurrency, locale)}
                        {totalAmount !== null &&
                          ` / ${formatCurrency(totalAmount, baseCurrency, locale)}`}
                      </span>
                    </div>
                    {totalAmount !== null && (
                      <>
                        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              'h-full rounded-full transition-[width]',
                              overAllocated ? 'bg-destructive' : 'bg-primary'
                            )}
                            style={{ width: `${allocationPercent}%` }}
                          />
                        </div>
                        <p
                          className={cn(
                            'mt-1.5 text-xs',
                            overAllocated ? 'text-destructive-text' : 'text-muted-foreground'
                          )}
                        >
                          {overAllocated
                            ? t('dialog.overAllocated', {
                                amount: formatCurrency(
                                  allocatedAmount - totalAmount,
                                  baseCurrency,
                                  locale
                                ),
                              })
                            : t('dialog.unallocated', {
                                amount: formatCurrency(
                                  totalAmount - allocatedAmount,
                                  baseCurrency,
                                  locale
                                ),
                              })}
                        </p>
                      </>
                    )}
                  </div>
                )}

                <div className="divide-y px-[min(1rem,3vw)]">
                  {fields.map((category) => (
                    <div
                      key={category.code}
                      className="flex min-h-12 flex-wrap items-center gap-2 py-2"
                    >
                      <Label
                        htmlFor={`budget-category-${category.code}`}
                        className="flex min-w-0 flex-[1_1_7rem] items-center gap-2 text-sm font-medium"
                      >
                        <CategoryIcon
                          code={category.code}
                          className="shrink-0 text-[var(--ticket)]"
                        />
                        {tCategory(category.code)}
                      </Label>
                      <div className="min-w-0 flex-[1_1_10rem]">
                        <BudgetAmountInput
                          id={`budget-category-${category.code}`}
                          issue={describe(category.issue)}
                          value={categoryAmounts[category.code] ?? ''}
                          onChange={(e) => {
                            setError('');
                            const value = e.target.value;
                            setCategoryAmounts((prev) => ({ ...prev, [category.code]: value }));
                          }}
                          placeholder="—"
                          aria-description={baseCurrency}
                          className="min-w-0 rounded-lg text-right tabular-nums"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>

            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                {t('dialog.hint')}
              </p>
              {(budget || hasDraftValues) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearBudget}
                  className="h-auto min-h-11 max-w-full whitespace-normal px-2 text-xs text-muted-foreground hover:text-destructive-text"
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  {t('dialog.clear')}
                </Button>
              )}
            </div>
          </div>

          <DialogFooter className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 border-t bg-background px-[min(1.25rem,4vw)] py-3 sm:space-x-0 [@media(min-height:680px)]:sticky [@media(min-height:680px)]:bottom-0">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isSaving}
              className="h-auto min-h-11 min-w-0 whitespace-normal"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={isSaving || invalid}
              className="h-auto min-h-11 min-w-0 whitespace-normal"
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('dialog.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
