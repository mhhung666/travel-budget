'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { MemberChoice } from '@/lib/memberNames';
import type { SplitComputation, SplitMode } from '@/lib/expenseSplit';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/constants/currencies';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { SplitState } from './useExpenseForm';

interface SplitSectionProps {
  members: MemberChoice[];
  splitMode: SplitMode;
  splitState: SplitState;
  split: SplitComputation;
  currency: string;
  anySelected: boolean;
  originalAmount: number;
  totalAmountTWD: number;
  onModeChange: (mode: string) => void;
  onToggle: (userId: string) => void;
  onValueChange: (userId: string, value: string) => void;
  onSelectAll: () => void;
}

/** 分帳對象：模式切換（均分／金額／百分比／份數）＋成員列＋分配摘要。 */
export function SplitSection({
  members,
  splitMode,
  splitState,
  split,
  currency,
  anySelected,
  originalAmount,
  totalAmountTWD,
  onModeChange,
  onToggle,
  onValueChange,
  onSelectAll,
}: SplitSectionProps) {
  const baseCurrency = useLedgerCurrency();
  const tExpense = useTranslations('expense');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const hintId = useId();
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const [expandable, setExpandable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const autoRemainder = splitMode === 'percent' || splitMode === 'amount';

  // Available space depends on both the amount and the user's text size.
  // Reading a full name must not toggle that person's participation.
  useLayoutEffect(() => {
    if (expanded || !list.current) return;
    const labels = [...list.current.querySelectorAll('[data-split-name]')];
    const measure = () => setExpandable(labels.some((el) => el.scrollWidth > el.clientWidth + 1));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    labels.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [members, expanded]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-muted-foreground">
          {tExpense('form.splitMethod')}
        </span>
        <div className="flex flex-wrap gap-1">
          {expandable && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpanded(!expanded)}
              aria-expanded={expanded}
              aria-controls={listId}
              className="h-auto min-h-11 whitespace-normal px-2 text-sm"
            >
              {tExpense(expanded ? 'split.collapseNames' : 'split.expandNames')}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onSelectAll}
            className="min-h-11 px-2 text-sm"
          >
            {tCommon('toggleAll')}
          </Button>
        </div>
      </div>

      {/* Split mode selector */}
      <ToggleGroup
        type="single"
        aria-label={tExpense('form.splitMethod')}
        value={splitMode}
        onValueChange={onModeChange}
        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(4rem,20%)),1fr))] gap-1"
      >
        {(['equal', 'amount', 'percent', 'shares'] as SplitMode[]).map((m) => (
          <ToggleGroupItem
            key={m}
            value={m}
            className="h-auto min-h-11 whitespace-normal px-1 text-sm [overflow-wrap:anywhere] data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            {tExpense(`split.${m}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {autoRemainder && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {tExpense('split.autoRemainder')}
        </p>
      )}

      <div ref={list} id={listId} className="space-y-2">
        {members.map((member) => {
          const state = splitState[member.id] || { selected: false, value: '' };
          const twdShare = split.twd[member.id] || 0;
          const unit =
            splitMode === 'percent'
              ? '%'
              : splitMode === 'shares'
                ? tExpense('split.shareUnit')
                : currency;

          return (
            <div
              key={member.id}
              className={cn(
                'grid min-h-11 grid-cols-[minmax(0,1fr)_fit-content(52%)] items-center gap-x-2 rounded-lg border px-2 transition-colors [overflow-wrap:anywhere]',
                state.selected
                  ? 'border-primary/20 bg-primary/5'
                  : 'border-border bg-transparent text-muted-foreground'
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <Checkbox
                  checked={state.selected}
                  onCheckedChange={() => onToggle(member.id)}
                  id={`split-${member.id}`}
                  // 未選時用淡色邊框，別留 primary(綠)邊——深色主題下綠邊會被誤讀成「已選」
                  className="relative size-5 before:absolute before:-inset-3 data-[state=unchecked]:border-muted-foreground"
                />
                <Label
                  htmlFor={`split-${member.id}`}
                  className="flex min-h-11 min-w-0 grow cursor-pointer items-center py-1 font-medium"
                >
                  <span
                    data-split-name
                    title={member.name}
                    className={cn('block w-full min-w-0 leading-snug', !expanded && 'truncate')}
                  >
                    {member.name}
                  </span>
                </Label>
              </div>

              {state.selected ? (
                <>
                  <span className="min-w-0 text-right text-sm tabular-nums text-foreground">
                    {formatCurrency(twdShare, baseCurrency, locale)}
                  </span>
                  {splitMode !== 'equal' && (
                    <div className="col-span-full mb-2 flex min-w-0 items-center gap-2">
                      <Input
                        aria-label={`${member.name} · ${unit}`}
                        inputMode="decimal"
                        aria-describedby={autoRemainder ? hintId : undefined}
                        placeholder={splitMode === 'shares' ? '1' : tExpense('split.auto')}
                        value={state.value}
                        onChange={(e) => onValueChange(member.id, e.target.value)}
                        type="number"
                        min="0"
                        // 預設 step=1 會讓瀏覽器擋下 12.50 這類小數金額，表單無法送出。
                        step="any"
                        className="h-11 min-w-0 flex-1 bg-background pr-2 text-right shadow-sm focus-visible:ring-1"
                      />
                      <span className="max-w-[40%] text-sm text-foreground">{unit}</span>
                    </div>
                  )}
                </>
              ) : (
                <span className="pr-2 text-right text-sm text-muted-foreground">—</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Allocation summary (ledger) */}
      {anySelected && originalAmount > 0 && (
        <p className="px-1 text-xs tabular-nums text-muted-foreground">
          {tExpense('split.allocated', {
            allocated: formatCurrency(split.allocatedTWD, baseCurrency, locale),
            total: formatCurrency(totalAmountTWD, baseCurrency, locale),
          })}
        </p>
      )}
    </div>
  );
}
