'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';
import { QueryStatus } from '@/components/common/QueryStatus';

import { memo, useId, useDeferredValue, useMemo, useRef, useState } from 'react';
import { memberChoices } from '@/lib/memberNames';
import { Plus, ReceiptText, Search, SearchX, SlidersHorizontal, X } from 'lucide-react';
import { EmptyState } from '@/components/common';
import { intlLocale } from '@/lib/relativeTime';
import { dateFromLocalDateKey, localDateKey } from '@/lib/tripStatus';
import { useLocalMinute } from '@/hooks/useLocalMinute';
import { useLocale, useTranslations } from 'next-intl';
import { CategoryIcon } from '@/components/TravelIcon';
import { CATEGORY_CODES } from '@/constants/categories';
import { formatCurrency } from '@/constants/currencies';
import { roundMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import type { Expense, Member, ItineraryDay } from '@/types';
import { ExportMenu } from '@/components/export';
import { exportExpenses, type ExportFormat } from '@/lib/exporters';
import ExpenseListItem from '@/components/trips/detail/ExpenseListItem';
import { ExpenseQuickFilters } from './ExpenseQuickFilters';
import { useCommentCounts } from '@/hooks/queries';
import {
  filterExpenses,
  countActiveFilters,
  EMPTY_EXPENSE_FILTERS,
  type ExpenseFilters,
} from '@/lib/expenseFilters';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';

/** 列表初次顯示的筆數，以及每次「顯示更多」的增量（純前端漸進渲染，避免長列表一次塞滿 DOM）。 */
const PAGE_SIZE = 20;
const EMPTY_DAYS: ItineraryDay[] = [];

interface TripExpensesProps {
  tripId: string;
  expenses: Expense[];
  members: Member[];
  itineraryDays?: ItineraryDay[];
  tripName?: string;
  isCurrentUserMember: boolean;
  currentUserId?: string;
  isCurrentUserAdmin: boolean;
  filters: ExpenseFilters;
  onFiltersChange: (filters: ExpenseFilters) => void;
  onAdd: () => void;
  onEdit: (expense: Expense) => void;
  onDelete: (id: string) => void;
}

/** 依日期（當地時區的同一天）分組後的一段支出。 */
interface ExpenseDayGroup {
  /** 穩定 key（該日第一筆的 toDateString）。 */
  key: string;
  label: string;
  total: number;
  expenses: Expense[];
}

/**
 * 支出分頁的內容：工具列（搜尋／篩選／匯出／新增）+ 依日期分組的支出列表。
 * 旅途中的心智模型是「今天花了什麼」，故以日期為段落、每段顯示當日小計；
 * 每筆為精簡摘要，點擊展開詳情（ExpenseListItem）。不再包 Card／Collapsible —
 * 這就是頁面的主內容。
 */
export default function TripExpenses({
  tripId,
  expenses,
  members,
  itineraryDays = EMPTY_DAYS,
  tripName,
  isCurrentUserMember,
  currentUserId,
  isCurrentUserAdmin,
  filters,
  onFiltersChange,
  onAdd,
  onEdit,
  onDelete,
}: TripExpensesProps) {
  const contextBase = useLedgerCurrency();
  const baseCurrency = expenses[0]?.ledger?.baseCurrency ?? contextBase;
  const tExpense = useTranslations('expense');
  const tExport = useTranslations('export');
  const tCategory = useTranslations('category');

  const noExportHint = useId();
  const [showFilters, setShowFilters] = useState(false);
  const choices = useMemo(
    () =>
      isCurrentUserMember
        ? memberChoices(members)
        : members.map(({ id, display_name }) => ({ id, name: display_name })),
    [members, isCurrentUserMember]
  );
  const duplicateLabels = useMemo(() => {
    if (!isCurrentUserMember) return;
    const labels = new Map<string, string>();
    choices.forEach(({ id, name }, index) => {
      if (name !== members[index].display_name) labels.set(id, name);
    });
    return labels.size ? labels : undefined;
  }, [choices, members, isCurrentUserMember]);
  // 本 trip 內出現過的所有標籤（供標籤篩選下拉）。
  const allTags = useMemo(() => [...new Set(expenses.flatMap((e) => e.tags))].sort(), [expenses]);
  const categories = useMemo(() => {
    const used = new Set(expenses.map((expense) => expense.category));
    return CATEGORY_CODES.filter((code) => used.has(code));
  }, [expenses]);
  const today = localDateKey(useLocalMinute());

  const activeCount = countActiveFilters(filters);
  const deferredFilters = useDeferredValue(filters);
  const isSearchPending = filters !== deferredFilters;

  const updateFilters = (patch: Partial<ExpenseFilters>) =>
    onFiltersChange({ ...filters, ...patch });

  const clearFilters = () => onFiltersChange(EMPTY_EXPENSE_FILTERS);
  const quickFilter = (
    label: string,
    field: 'today' | 'payerId' | 'participantId' | 'category',
    value: string
  ) => {
    const active =
      field === 'today'
        ? filters.dateFrom === value && filters.dateTo === value
        : filters[field] === value;
    const patch =
      field === 'today'
        ? { dateFrom: active ? '' : value, dateTo: active ? '' : value }
        : { [field]: active ? 'all' : value };
    return (
      <Button
        key={field + value}
        type="button"
        variant="outline"
        aria-pressed={active}
        className="min-h-11 shrink-0 rounded-full px-3 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        onClick={() => updateFilters(patch)}
      >
        {label}
      </Button>
    );
  };

  // 手機篩選區展開後佔滿首屏：提供「查看 N 筆結果」收合面板並捲回列表（條件保留）。
  const sectionRef = useRef<HTMLElement>(null);
  // Display, counts and downloads use the same matches, before list pagination.
  const filtered = useMemo(
    () => filterExpenses(expenses, deferredFilters),
    [expenses, deferredFilters]
  );
  const matchCount = filtered.length;
  const showResults = () => {
    setShowFilters(false);
    requestAnimationFrame(() => {
      const section = sectionRef.current;
      if (section && section.getBoundingClientRect().top < 0) {
        section.scrollIntoView({ block: 'start' });
      }
    });
  };

  const buildExport = (format: ExportFormat) =>
    exportExpenses(
      filtered,
      format,
      {
        heading: tExport('expense.heading'),
        total: tExport('expense.total'),
        day: (n) => tExport('itinerary.day', { n }),
        unavailable: tExport('expense.unavailable'),
        columns: {
          date: tExport('expense.colDate'),
          description: tExport('expense.colDescription'),
          category: tExport('expense.colCategory'),
          payer: tExport('expense.colPayer'),
          amountTwd: tExpense('form.amount'),
          originalAmount: tExport('expense.colOriginalAmount'),
          currency: tExport('expense.colCurrency'),
          rate: tExport('expense.colRate'),
          splits: tExport('expense.colSplits'),
          tags: tExport('expense.colTags'),
          days: tExport('expense.colDays'),
          activity: tExport('expense.colActivity'),
        },
        category: (key) => (CATEGORY_CODES.includes(key) ? tCategory(key) : key),
      },
      baseCurrency,
      itineraryDays
    );

  return (
    <section
      ref={sectionRef}
      aria-label={tExpense('title')}
      className="scroll-mt-[calc(var(--trip-space-header-height,0px)+1rem)]"
    >
      {/* Toolbar: search + filter toggle + export + add（行動端的新增走空間 FAB） */}
      <div className="mb-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-[1_1_10rem]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Label htmlFor="expense-search" className="sr-only">
              {tExpense('search')}
            </Label>
            <Input
              id="expense-search"
              className={cn('pl-9', filters.keyword && 'pr-11')}
              placeholder={tExpense('searchPlaceholder')}
              value={filters.keyword}
              onChange={(e) => updateFilters({ keyword: e.target.value })}
            />
            {filters.keyword && (
              <button
                type="button"
                onClick={() => updateFilters({ keyword: '' })}
                aria-label={tExpense('clearSearch')}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={showFilters ? 'secondary' : 'outline'}
              onClick={() => setShowFilters((v) => !v)}
              className="min-w-11 gap-2 px-3 sm:px-4"
              aria-expanded={showFilters}
              aria-label={tExpense('filters')}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden sm:inline">{tExpense('filters')}</span>
              {activeCount > 0 && (
                <Badge variant="default" className="ml-1 h-5 min-w-[1.25rem] justify-center px-1.5">
                  {activeCount}
                </Badge>
              )}
            </Button>
            <ExportMenu
              build={buildExport}
              fileBaseName={`${tripName ?? 'trip'}-${tExport('expense.heading')}`}
              disabled={isSearchPending || !filtered.length}
              describedBy={!isSearchPending && !filtered.length ? noExportHint : undefined}
              scopeLabel={
                activeCount ? tExport('expense.filtered', { count: matchCount }) : undefined
              }
              size="default"
              className="min-w-11 px-3 sm:px-4"
              labelClassName="hidden sm:inline"
            />
            {isCurrentUserMember && expenses.length > 0 && (
              <Button
                onClick={onAdd}
                className="hidden gap-2 whitespace-nowrap px-3 sm:px-4 md:inline-flex"
                aria-label={tExpense('add')}
              >
                <Plus className="h-4 w-4" />
                <span>{tExpense('add')}</span>
              </Button>
            )}
          </div>
        </div>

        {(expenses.length > 0 || activeCount > 0) && (
          <ExpenseQuickFilters>
            {activeCount > 0 && !showFilters && (
              <Button
                type="button"
                variant="ghost"
                onClick={clearFilters}
                className="min-h-11 shrink-0 rounded-full px-2"
              >
                <X className="mr-1 h-4 w-4" aria-hidden />
                {tExpense('filterClear')}
              </Button>
            )}
            {quickFilter(tExpense('today'), 'today', today)}
            {isCurrentUserMember && currentUserId && members.length > 1 && (
              <>
                {quickFilter(tExpense('paidByMe'), 'payerId', currentUserId)}
                {quickFilter(tExpense('includesMe'), 'participantId', currentUserId)}
              </>
            )}
            {categories.length > 1 &&
              categories.map((category) => quickFilter(tCategory(category), 'category', category))}
          </ExpenseQuickFilters>
        )}

        {!isSearchPending && !filtered.length && (
          <p id={noExportHint} className="text-sm text-muted-foreground">
            {tExpense('noExportResults')}
          </p>
        )}

        {/* Advanced filter panel */}
        {showFilters && (
          <div className="space-y-3 rounded-lg border bg-muted/30 p-[min(0.75rem,3vw)] sm:p-4">
            <div className="flex flex-wrap items-end gap-3 [&>div]:min-w-0 [&>div]:flex-[1_1_8.5rem]">
              <div className="space-y-1.5">
                <Label htmlFor="filter-category">{tExpense('filterCategory')}</Label>
                <Select
                  value={filters.category}
                  onValueChange={(value) => updateFilters({ category: value })}
                >
                  <SelectTrigger id="filter-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tExpense('filterAll')}</SelectItem>
                    {CATEGORY_CODES.map((code) => (
                      <SelectItem key={code} value={code}>
                        <span className="inline-flex items-center gap-2">
                          <CategoryIcon code={code} size={18} />
                          {tCategory(code)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="filter-payer">{tExpense('filterPayer')}</Label>
                <Select
                  value={filters.payerId}
                  onValueChange={(value) => updateFilters({ payerId: value })}
                >
                  <SelectTrigger id="filter-payer">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tExpense('filterAll')}</SelectItem>
                    {choices.map((member) => (
                      <SelectItem key={member.id} value={member.id.toString()}>
                        {member.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="filter-participant">{tExpense('filterParticipant')}</Label>
                <Select
                  value={filters.participantId}
                  onValueChange={(value) => updateFilters({ participantId: value })}
                >
                  <SelectTrigger id="filter-participant">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tExpense('filterAll')}</SelectItem>
                    {choices.map((member) => (
                      <SelectItem key={member.id} value={member.id.toString()}>
                        {member.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {(allTags.length > 0 || filters.tag !== 'all') && (
                <div className="space-y-1.5">
                  <Label htmlFor="filter-tag">{tExpense('filterTag')}</Label>
                  <Select
                    value={filters.tag}
                    onValueChange={(value) => updateFilters({ tag: value })}
                  >
                    <SelectTrigger id="filter-tag">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{tExpense('filterAll')}</SelectItem>
                      {allTags.map((tag) => (
                        <SelectItem key={tag} value={tag}>
                          {tag}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="paired-fields flex-1">
                <div className="space-y-1.5">
                  <Label htmlFor="filter-date-from">{tExpense('dateFrom')}</Label>
                  <Input
                    id="filter-date-from"
                    type="date"
                    value={filters.dateFrom}
                    max={filters.dateTo || undefined}
                    onChange={(e) => updateFilters({ dateFrom: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="filter-date-to">{tExpense('dateTo')}</Label>
                  <Input
                    id="filter-date-to"
                    type="date"
                    value={filters.dateTo}
                    min={filters.dateFrom || undefined}
                    onChange={(e) => updateFilters({ dateTo: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 sm:flex">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={clearFilters}
                  disabled={activeCount === 0}
                  className="h-auto gap-2 whitespace-normal text-muted-foreground"
                >
                  <X className="h-4 w-4" aria-hidden />
                  {tExpense('filterClear')}
                </Button>
                <Button
                  type="button"
                  onClick={showResults}
                  className="h-auto whitespace-normal sm:hidden"
                >
                  {tExpense('viewResults', { count: matchCount })}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div aria-busy={isSearchPending} className={isSearchPending ? 'opacity-60' : undefined}>
        <ExpenseResults
          tripId={tripId}
          duplicateLabels={duplicateLabels}
          hasExpenses={expenses.length > 0}
          filtered={filtered}
          itineraryDays={itineraryDays}
          isCurrentUserMember={isCurrentUserMember}
          currentUserId={currentUserId}
          isCurrentUserAdmin={isCurrentUserAdmin}
          filters={deferredFilters}
          onFiltersChange={onFiltersChange}
          onAdd={onAdd}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </div>
    </section>
  );
}

// Memo boundary is essential: urgent input updates must skip list filtering and rows.
const ExpenseResults = memo(function ExpenseResults({
  tripId,
  duplicateLabels,
  hasExpenses,
  filtered,
  itineraryDays,
  isCurrentUserMember,
  currentUserId,
  isCurrentUserAdmin,
  filters,
  onFiltersChange,
  onAdd,
  onEdit,
  onDelete,
}: Pick<
  TripExpensesProps,
  | 'tripId'
  | 'isCurrentUserMember'
  | 'currentUserId'
  | 'isCurrentUserAdmin'
  | 'filters'
  | 'onFiltersChange'
  | 'onAdd'
  | 'onEdit'
  | 'onDelete'
> & {
  hasExpenses: boolean;
  filtered: Expense[];
  itineraryDays: ItineraryDay[];
  duplicateLabels?: ReadonlyMap<string, string>;
}) {
  const baseCurrency = useLedgerCurrency();
  const locale = useLocale();
  const tExpense = useTranslations('expense');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const countsQuery = useCommentCounts(tripId, isCurrentUserMember);
  const { data: commentCounts = {} } = countsQuery;

  const toggleExpanded = (expenseId: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(expenseId)) next.delete(expenseId);
      else next.add(expenseId);
      return next;
    });

  // 行程日 id → 日序，供支出項顯示「Day N」標籤。
  const dayNumberById = useMemo(
    () => new Map(itineraryDays.map((d) => [d.id, d.day_number])),
    [itineraryDays]
  );

  const [previousFilters, setPreviousFilters] = useState(filters);
  if (previousFilters !== filters) {
    setPreviousFilters(filters);
    setVisibleCount(PAGE_SIZE);
  }
  const activeCount = countActiveFilters(filters);
  const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  // 依日期分組（沿用伺服器的日期排序；同一天以當地時區歸組）。
  const groups = useMemo<ExpenseDayGroup[]>(() => {
    const byDay = new Map<string, ExpenseDayGroup>();
    for (const expense of visible) {
      const key = expense.date.slice(0, 10);
      let group = byDay.get(key);
      if (!group) {
        group = {
          key,
          label:
            dateFromLocalDateKey(key)?.toLocaleDateString(intlLocale(locale), {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              weekday: 'short',
            }) ?? key,
          total: 0,
          expenses: [],
        };
        byDay.set(key, group);
      }
      group.total += expense.amount;
      group.expenses.push(expense);
    }
    return [...byDay.values()];
  }, [visible, locale]);

  return (
    <>
      {isCurrentUserMember && <QueryStatus query={countsQuery} />}
      {!hasExpenses ? (
        <EmptyState
          icon={ReceiptText}
          title={tExpense('noExpenses')}
          description={tExpense(isCurrentUserMember ? 'clickToAdd' : 'noExpensesReadOnly')}
          action={
            isCurrentUserMember ? (
              <Button onClick={onAdd} className="gap-2">
                <Plus className="h-4 w-4" />
                {tExpense('addFirst')}
              </Button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={tExpense('noFilterResults')}
          description={tExpense('noFilterResultsHint')}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => onFiltersChange(EMPTY_EXPENSE_FILTERS)}
              className="gap-2"
            >
              <X className="h-4 w-4" aria-hidden />
              {tExpense('clearSearchAndFilters')}
            </Button>
          }
        />
      ) : (
        <>
          {activeCount > 0 && (
            <p className="mb-3 text-sm text-muted-foreground">
              {tExpense('resultCount', { count: filtered.length })}
            </p>
          )}
          <div className="space-y-5">
            {groups.map((group) => (
              <div key={group.key} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 px-1 [overflow-wrap:anywhere]">
                  <h3 className="text-sm font-medium text-muted-foreground">{group.label}</h3>
                  <span className="ml-auto text-right text-sm tabular-nums text-muted-foreground">
                    {formatCurrency(roundMoney(group.total), baseCurrency, locale)}
                  </span>
                </div>
                <div className="space-y-2">
                  {group.expenses.map((expense) => (
                    <ExpenseListItem
                      key={expense.id}
                      expense={expense}
                      duplicateLabels={duplicateLabels}
                      tripId={tripId}
                      dayNumbers={expense.itinerary_day_ids
                        .filter((id) => dayNumberById.has(id))
                        .map((id) => dayNumberById.get(id)!)
                        .sort((a, b) => a - b)}
                      commentCount={commentCounts[expense.id] ?? 0}
                      isCurrentUserMember={isCurrentUserMember}
                      currentUserId={currentUserId}
                      isCurrentUserAdmin={isCurrentUserAdmin}
                      expanded={expandedIds.has(expense.id)}
                      onToggle={() => toggleExpanded(expense.id)}
                      onEdit={onEdit}
                      onDelete={onDelete}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {filtered.length > visibleCount && (
            <div className="mt-6 flex justify-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              >
                {tExpense('showMore', { count: filtered.length - visibleCount })}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
});
