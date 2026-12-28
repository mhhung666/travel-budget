'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useState } from 'react';
import { CalendarDays, ChevronDown, CloudOff, Edit2, Loader2, Trash2 } from 'lucide-react';
import { intlLocale } from '@/lib/relativeTime';
import { dateFromLocalDateKey } from '@/lib/tripStatus';
import { useLocale, useTranslations } from 'next-intl';
import { CategoryIcon } from '@/components/TravelIcon';
import { formatCurrency } from '@/constants/currencies';
import type { Expense } from '@/types';
import { roundMoney } from '@/lib/money';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { isOptimisticId } from '@/lib/optimisticExpense';
import { ReceiptThumb } from '@/components/trips/detail/ReceiptAttachments';
import { ExpenseComments, ExpenseCommentsToggle } from '@/components/expenses';
import { cn } from '@/lib/utils';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

function PendingExpense() {
  const t = useTranslations('offline');
  const online = useOnlineStatus();
  return (
    <Badge variant="outline" className="gap-1 px-1.5 font-normal text-foreground">
      {online ? (
        <Loader2 aria-hidden className="size-3 motion-safe:animate-spin" />
      ) : (
        <CloudOff aria-hidden className="size-3" />
      )}
      {t(online ? 'savingShort' : 'pending')}
    </Badge>
  );
}

interface ExpenseListItemProps {
  expense: Expense;
  duplicateLabels?: ReadonlyMap<string, string>;
  tripId: string;
  /** 此筆支出關聯的行程日序（已過濾、排序），供「Day N」標籤。 */
  dayNumbers: number[];
  commentCount: number;
  isCurrentUserMember: boolean;
  currentUserId?: string;
  isCurrentUserAdmin: boolean;
  expanded: boolean;
  onToggle: () => void;
  onEdit: (expense: Expense) => void;
  onDelete: (id: string) => void;
}

/**
 * 統一的支出列表項（取代舊 TripExpenses 內嵌大卡片）：
 * 收合時顯示兩行內的摘要，展開可看完整文字（分類 icon＋描述＋付款人／金額），整列可點（≥44px 觸控目標）；
 * 展開才載入分帳、標籤、收據與留言，行動端列表因此可一眼掃過「今天花了什麼」。
 */
export default function ExpenseListItem({
  expense,
  duplicateLabels,
  tripId,
  dayNumbers,
  commentCount,
  isCurrentUserMember,
  currentUserId,
  isCurrentUserAdmin,
  expanded,
  onToggle,
  onEdit,
  onDelete,
}: ExpenseListItemProps) {
  const locale = useLocale();
  const contextBase = useLedgerCurrency();
  const baseCurrency = expense.ledger?.baseCurrency ?? contextBase;
  const tExpense = useTranslations('expense');
  const tItinerary = useTranslations('itinerary');

  const [commentsOpen, setCommentsOpen] = useState(false);

  const pending = isOptimisticId(expense.id);
  const payer = duplicateLabels?.get(expense.payer_id) ?? expense.payer_name;

  return (
    <div className="rounded-lg border bg-card shadow-sm transition-shadow hover:shadow-md">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="grid min-h-[3.5rem] w-full grid-cols-[2.25rem_minmax(0,1fr)_1rem] items-start gap-x-2 gap-y-1 px-3 py-2.5 text-left [overflow-wrap:anywhere] sm:grid-cols-[2.25rem_minmax(0,1fr)_fit-content(43%)_1rem] sm:items-center"
      >
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-base"
        >
          <CategoryIcon code={expense.category} />
        </span>

        <span className="min-w-0 flex-1">
          <span
            className={cn('font-medium', expanded ? 'block whitespace-pre-wrap' : 'line-clamp-2')}
          >
            {expense.description}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className="flex min-w-0 max-w-full items-baseline gap-1">
              <span className={cn('min-w-0', !expanded && 'truncate')} title={payer}>
                {payer}
              </span>
              <span className="shrink-0">{tExpense('paidBy')}</span>
            </span>
            {pending && <PendingExpense />}
          </span>
        </span>

        <span className="expense-row-amount min-w-0 text-right max-sm:col-start-2 max-sm:row-start-2 max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-2">
          <span className="block font-semibold tabular-nums text-primary">
            {formatCurrency(expense.amount, baseCurrency, locale)}
          </span>
          {expense.currency !== baseCurrency && (
            <span className="block text-xs tabular-nums text-muted-foreground">
              {Number(expense.original_amount).toLocaleString(intlLocale(locale))}{' '}
              {expense.currency}
            </span>
          )}
        </span>

        <ChevronDown
          aria-hidden
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform max-sm:col-start-3 max-sm:row-start-1 max-sm:mt-1',
            expanded && 'rotate-180'
          )}
        />
      </button>

      {expanded && (
        <div className="space-y-3 border-t px-3 pb-3 pt-3 [overflow-wrap:anywhere]">
          {/* 日期／匯率／Day／標籤 */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>
              {dateFromLocalDateKey(expense.date.slice(0, 10))?.toLocaleDateString(
                intlLocale(locale)
              ) ?? expense.date}
            </span>
            {expense.currency !== baseCurrency && (
              <span>
                · {tExpense('rate')} {expense.exchange_rate}
              </span>
            )}
            {dayNumbers.map((dayNumber) => (
              <Badge
                key={dayNumber}
                variant="secondary"
                className="gap-1 font-normal text-muted-foreground"
              >
                <CalendarDays className="h-3 w-3" />
                {tItinerary('dayLabel', { dayNumber })}
              </Badge>
            ))}
            {expense.tags.map((tag) => (
              <Badge
                key={tag}
                variant="outline"
                className="max-w-full whitespace-normal font-normal"
              >
                {tag}
              </Badge>
            ))}
          </div>

          {/* 分帳 */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {tExpense('splitMembers')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {expense.splits.map((split) => (
                <Badge
                  key={split.user_id}
                  variant="outline"
                  className="max-w-full whitespace-normal font-normal"
                >
                  {duplicateLabels?.get(split.user_id) ?? split.display_name}:{' '}
                  {formatCurrency(roundMoney(split.share_amount), baseCurrency, locale)}
                </Badge>
              ))}
            </div>
          </div>

          {/* 收據 */}
          {expense.attachments && expense.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {expense.attachments.map((a) => (
                <ReceiptThumb key={a.key} tripId={tripId} attachment={a} />
              ))}
            </div>
          )}

          {/* 留言＋操作（optimistic 尚無 server id，等建立完成才可操作） */}
          {!pending && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ExpenseCommentsToggle
                count={commentCount}
                open={commentsOpen}
                onToggle={() => setCommentsOpen((v) => !v)}
              />
              {isCurrentUserMember && (
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-11 gap-1.5 md:h-9"
                    onClick={() => onEdit(expense)}
                  >
                    <Edit2 className="h-4 w-4" />
                    {tExpense('edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-11 gap-1.5 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
                    onClick={() => onDelete(expense.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                    {tExpense('delete')}
                  </Button>
                </div>
              )}
            </div>
          )}

          {!pending && commentsOpen && (
            <ExpenseComments
              tripId={tripId}
              expenseId={expense.id}
              currentUserId={currentUserId}
              isAdmin={isCurrentUserAdmin}
            />
          )}
        </div>
      )}
    </div>
  );
}
