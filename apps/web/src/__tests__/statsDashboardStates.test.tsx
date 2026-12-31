import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StatsDashboard, { type StatsDashboardViewState } from '@/components/stats/StatsDashboard';
import type { StatsData } from '@/types';
import { generateStatsInsights, STATS_INSIGHT_RULE_VERSION } from '@/lib/statsInsights';

vi.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => (key: string, values?: { percentage?: number }) =>
    key === 'dimensionMeta' ? `${values?.percentage}%` : key,
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/stats/DateRangeFilter', () => ({
  default: () => <div data-testid="date-filter" />,
}));

vi.mock('@/components/stats/ExpenseHistogram', () => ({
  default: () => <div data-testid="expense-histogram" />,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const viewState: StatsDashboardViewState = {
  dimension: 'category',
  metric: 'amount',
  interval: 'day',
  detailFilters: {},
};

const emptyStats: StatsData = {
  categoryStats: [],
  tripStats: [],
  tagStats: [],
  totalAmount: 0,
  totalExpenses: 0,
  tripCount: 0,
  averagePerTrip: 0,
  startDate: '2026-07-01',
  endDate: '2026-07-31',
  timeline: {
    interval: 'day',
    dataPoints: [],
    totalAmount: 0,
    totalCount: 0,
  },
  insights: [],
  insightRuleVersion: STATS_INSIGHT_RULE_VERSION,
};

const populatedStats: StatsData = {
  ...emptyStats,
  categoryStats: [
    {
      category: 'food',
      total: 500,
      count: 1,
    },
  ],
  tripStats: [
    {
      tripId: 'trip-1',
      tripName: 'Tokyo',
      total: 500,
      count: 1,
    },
  ],
  totalAmount: 500,
  totalExpenses: 1,
  tripCount: 1,
  averagePerTrip: 500,
  timeline: {
    interval: 'day',
    dataPoints: [
      {
        startDate: '2026-07-12',
        endDate: '2026-07-12',
        amount: 500,
        count: 1,
      },
    ],
    totalAmount: 500,
    totalCount: 1,
  },
};

function renderDashboard(overrides: Partial<React.ComponentProps<typeof StatsDashboard>> = {}) {
  const props: React.ComponentProps<typeof StatsDashboard> = {
    stats: emptyStats,
    loading: false,
    error: '',
    onRetry: vi.fn(),
    startDate: '2026-07-01',
    endDate: '2026-07-31',
    onStartDateChange: vi.fn(),
    onEndDateChange: vi.fn(),
    onYearSelect: vi.fn(),
    preset: null,
    onPresetChange: vi.fn(),
    viewState,
    onViewStateChange: vi.fn(),
    expenseDetails: [
      {
        id: 'expense-1',
        date: '2026-07-12',
        description: 'Dinner',
        amount: 500,
        tripName: 'Tokyo',
        tripId: 'trip-1',
        category: 'food',
      },
    ],
    ...overrides,
  };
  return { ...render(<StatsDashboard {...props} />), props };
}

describe('personal statistics recovery states', () => {
  it('keeps one date filter during the first read and the existing summary during refresh', () => {
    const { props, rerender } = renderDashboard({ loading: true, stats: null });
    const placeholder = screen.getByRole('status', { name: 'loading' });
    expect(placeholder).toHaveAttribute('data-immediate', 'true');
    expect(placeholder).not.toHaveClass('container');
    const filter = screen.getByTestId('date-filter');
    expect(screen.queryByRole('main')).toBeNull(); // AppShell owns the landmark.
    expect(screen.queryByText('emptyPeriodTitle')).toBeNull();

    rerender(<StatsDashboard {...props} stats={populatedStats} />);
    expect(screen.getByTestId('date-filter')).toBe(filter);
    expect(placeholder).not.toBeInTheDocument();
    expect(screen.getByText('updating')).toBeVisible();
    expect(screen.getByRole('region', { name: 'statsSummary' })).toBeVisible();
  });

  it('explains the expense-date scope alongside the trip count in the summary', () => {
    renderDashboard({ stats: populatedStats });
    const metric = screen.getByText('tripCount').closest('div');
    expect(metric).toHaveTextContent('tripCountValue');
    expect(metric).toHaveTextContent('tripCountHint');
  });

  it('keeps short cache refreshes silent and announces a slow one without hiding the summary', () => {
    vi.useFakeTimers();
    const { props, rerender } = renderDashboard({
      loading: true,
      refreshingCached: true,
      stats: populatedStats,
    });
    const summary = screen.getByRole('region', { name: 'statsSummary' });
    act(() => vi.advanceTimersByTime(300));
    expect(screen.queryByText('updating')).toBeNull();
    rerender(<StatsDashboard {...props} loading={false} />);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByText('updating')).toBeNull();
    rerender(<StatsDashboard {...props} />);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByText('updating')).toHaveAttribute('role', 'status');
    expect(summary).toBeVisible();
    rerender(<StatsDashboard {...props} loading={false} />);
    expect(screen.queryByText('updating')).toBeNull();
  });

  it.each([
    [0.5, 100],
    [0, 0],
  ])('shows the actual share of a converted total of %s', (amount, percent) => {
    renderDashboard({
      stats: {
        ...populatedStats,
        categoryStats: [{ category: 'food', total: amount, count: 1 }],
        totalAmount: amount,
        report: {
          displayCurrency: 'USD',
          ratesAsOf: 1234,
          status: 'complete',
          estimated: true,
          includedCount: 1,
          totalCount: 1,
          byCurrency: [
            { currency: 'TWD', amount: amount * 32, count: 1, pendingCount: 0, pendingAmount: 0 },
          ],
        },
      },
    });
    const label = screen.getByText(`${percent}%`);
    expect(label.closest('button')?.querySelector('[style]')).toHaveStyle({ width: `${percent}%` });
  });

  it('shows a single ISO code and an exact zero when no rate is required', () => {
    renderDashboard({
      stats: {
        ...populatedStats,
        report: {
          displayCurrency: 'TWD',
          ratesAsOf: 1234,
          status: 'complete',
          estimated: false,
          includedCount: 2,
          totalCount: 2,
          byCurrency: [
            { currency: 'TWD', amount: 500, count: 1, pendingCount: 0, pendingAmount: 0 },
            { currency: 'GBP', amount: 0, count: 1, pendingCount: 0, pendingAmount: 0 },
          ],
        },
      },
      expenseDetails: [
        {
          id: 'e',
          date: '2026-07-12',
          description: 'Dinner',
          tripName: 'London',
          amount: 0,
          ledger: { baseCurrency: 'GBP', moneyScale: 2 },
          conversion: { displayAmount: 0, quoteDate: null, rate: null },
        },
      ],
    });
    expect(screen.getAllByText('GBP 0')).toHaveLength(2);
    expect(screen.getByText('NT$0')).toBeInTheDocument();
    expect(screen.queryByText('estimated')).not.toBeInTheDocument();
    expect(screen.queryByText('waiting')).not.toBeInTheDocument();
  });

  it('keeps date controls when an uncached report is paused without claiming there are no expenses', () => {
    renderDashboard({ stats: null, paused: true });
    expect(screen.getByText('queryPaused')).toBeInTheDocument();
    expect(screen.queryByText('emptyPeriodTitle')).not.toBeInTheDocument();
    expect(screen.getByTestId('date-filter')).toBeInTheDocument();
  });

  it('never presents uncached details as an empty result while offline', () => {
    renderDashboard({ stats: populatedStats, expenseDetails: [], expenseDetailsPaused: true });
    expect(screen.getByText('queryPaused')).toBeInTheDocument();
    expect(screen.queryByText('noFilteredExpenses')).not.toBeInTheDocument();
  });

  it('announces an unusually slow filtered page and retires the message when rows arrive', () => {
    vi.useFakeTimers();
    const { props, rerender } = renderDashboard({ stats: populatedStats });
    rerender(<StatsDashboard {...props} expenseDetails={[]} expenseDetailsLoading />);
    act(() => vi.advanceTimersByTime(300));
    expect(screen.queryByText('loadingExpenses')).toBeNull();
    act(() => vi.advanceTimersByTime(150));
    expect(screen.getByText('loadingExpenses')).toHaveAttribute('role', 'status');
    expect(screen.queryByText('noFilteredExpenses')).toBeNull();
    rerender(<StatsDashboard {...props} />);
    expect(screen.queryByText('loadingExpenses')).toBeNull();
    expect(screen.getByText('Dinner')).toBeVisible();
  });

  it('marks only the missing details busy and keeps the finished summary and cached rows available', () => {
    const { props, rerender } = renderDashboard({ stats: populatedStats });
    rerender(<StatsDashboard {...props} expenseDetails={[]} expenseDetailsLoading />);
    const summary = screen.getByRole('region', { name: 'statsSummary' });
    const details = screen.getByRole('region', { name: 'filteredExpenses', busy: true });
    expect(summary).toBeVisible();
    expect(summary.closest('[aria-busy=true]')).toBeNull();
    expect(screen.queryByText('loadingExpenses')).toBeNull();
    expect(screen.queryByText('noFilteredExpenses')).toBeNull();
    expect(details.querySelector('[aria-hidden=true]')).toBeVisible();

    rerender(<StatsDashboard {...props} expenseDetailsLoading />);
    expect(details).not.toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Dinner')).toBeVisible();
    expect(screen.getByRole('region', { name: 'statsSummary' })).toBe(summary);
    rerender(<StatsDashboard {...props} expenseDetails={[]} />);
    expect(screen.getByText('noFilteredExpenses')).toBeVisible();
    expect(details).not.toHaveAttribute('aria-busy', 'true');
  });

  it.each([
    ['expenseDetailsPaused', 'queryPaused'],
    ['expenseDetailsError', 'expenseLoadError'],
  ] as const)('replaces the detail placeholder on %s', (state, message) => {
    const { props, rerender } = renderDashboard({
      stats: populatedStats,
      expenseDetails: [],
      expenseDetailsLoading: true,
    });
    const details = screen.getByRole('region', { name: 'filteredExpenses', busy: true });
    rerender(<StatsDashboard {...props} {...{ [state]: true }} />);
    expect(details).not.toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.queryByText('noFilteredExpenses')).toBeNull();
    expect(screen.queryByText('loadingExpenses')).toBeNull();
  });

  it('keeps exact ledger shares accessible when no quote exists and disables monetary comparisons', async () => {
    const user = userEvent.setup();
    const onLedgerChange = vi.fn();
    const { props } = renderDashboard({
      onLedgerChange,
      stats: {
        ...populatedStats,
        totalAmount: null,
        averagePerTrip: null,
        report: {
          displayCurrency: 'USD',
          ratesAsOf: 1234,
          status: 'unavailable',
          estimated: false,
          includedCount: 0,
          totalCount: 1,
          byCurrency: [
            { currency: 'JPY', amount: 500, count: 1, pendingAmount: 500, pendingCount: 1 },
          ],
        },
      },
      expenseDetails: [
        {
          id: 'e',
          date: '2026-07-12',
          description: 'Dinner',
          tripName: 'Tokyo',
          amount: 500,
          ledger: { baseCurrency: 'JPY', moneyScale: 2 },
          conversion: { displayAmount: null, rate: null, quoteDate: null },
        },
      ],
    });
    expect(screen.getAllByText('waiting')).toHaveLength(2);
    expect(screen.getByText('Dinner')).toBeInTheDocument();
    expect(screen.queryByText('travelInsights')).not.toBeInTheDocument();
    expect(screen.queryByText('expenseSortHighest')).not.toBeInTheDocument();
    expect(screen.queryByText('averagePerTrip')).not.toBeInTheDocument();
    expect(screen.queryByText('$0')).not.toBeInTheDocument();
    await user.click(screen.getByText('byLedger'));
    await user.click(screen.getByRole('button', { name: 'onlyLedger' }));
    expect(onLedgerChange).toHaveBeenCalledWith('JPY');
    await user.click(screen.getByRole('button', { name: 'refresh' }));
    expect(props.onRetry).toHaveBeenCalledOnce();
  });

  it('distinguishes converted amounts from each ledger share and displays actual quote dates', () => {
    renderDashboard({
      stats: {
        ...populatedStats,
        report: {
          displayCurrency: 'TWD',
          ratesAsOf: 1234,
          status: 'complete',
          estimated: true,
          includedCount: 1,
          totalCount: 1,
          byCurrency: [
            { currency: 'JPY', amount: 2500, count: 1, pendingAmount: 0, pendingCount: 0 },
          ],
        },
      },
      expenseDetails: [
        {
          id: 'e',
          date: '2026-07-12',
          description: 'Dinner',
          tripName: 'Tokyo',
          amount: 2500,
          ledger: { baseCurrency: 'JPY', moneyScale: 2 },
          conversion: { displayAmount: 500, rate: 0.2, quoteDate: '2026-07-10' },
        },
      ],
    });
    expect(screen.getByText('estimated')).toBeInTheDocument();
    expect(screen.getAllByText('≈ NT$500').length).toBeGreaterThan(1);
    expect(screen.getByText('quote')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'inCurrency' })).toHaveAttribute(
      'href',
      '/settings#display-currency'
    );
  });

  it('safely renders statistics restored from the pre-insights cache schema', () => {
    const legacyStats = {
      ...populatedStats,
      insights: undefined,
      insightRuleVersion: undefined,
    } as unknown as StatsData;

    expect(() => renderDashboard({ stats: legacyStats })).not.toThrow();
    expect(screen.queryByText('advancedInsight.heading')).toBeNull();
  });

  it('shows an actionable retry state when the initial request fails', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    renderDashboard({ stats: null, error: 'INTERNAL_ERROR', onRetry });

    expect(screen.queryByText('loadErrorTitle')).not.toBeNull();
    expect(screen.queryByText('INTERNAL_ERROR')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('offers quick add and all-time actions when a period has no expenses', async () => {
    const user = userEvent.setup();
    const onPresetChange = vi.fn();
    const onViewStateChange = vi.fn();

    renderDashboard({ onPresetChange, onViewStateChange });

    expect(screen.queryByText('emptyPeriodTitle')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'logExpense' }).getAttribute('href')).toBe(
      '/quick-add'
    );
    await user.click(screen.getByRole('button', { name: 'viewAllTime' }));
    expect(onPresetChange).toHaveBeenCalledWith('all');
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      detailFilters: {},
    });
  });

  it('keeps stale data visible and allows retry after a background failure', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    renderDashboard({ stats: populatedStats, error: 'INTERNAL_ERROR', onRetry });

    expect(screen.queryByText('updateErrorTitle')).not.toBeNull();
    expect(screen.queryByTestId('expense-histogram')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe('personal statistics dashboard interactions', () => {
  it('uses spending days, compares the matching period and drills into an exact item without sending its text', async () => {
    const user = userEvent.setup();
    const itemId = 'a'.repeat(24);
    const onViewStateChange = vi.fn();
    renderDashboard({
      stats: {
        ...populatedStats,
        spendingDays: 1,
        averagePerDay: 500,
        itemStats: [{ itemId, category: 'food', description: 'Coffee', total: 500, count: 1 }],
        comparison: {
          startDate: '2025-07-01',
          endDate: '2025-07-31',
          totalAmount: 400,
          estimated: false,
        },
      },
      viewState: { ...viewState, dimension: 'item' },
      onViewStateChange,
    });
    expect(screen.getByText('dayAverage')).toBeInTheDocument();
    expect(screen.getByText('changeUp')).toBeInTheDocument();
    expect(screen.getByText('lastYearShare')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Coffee/ }));
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      dimension: 'item',
      detailFilters: { category: undefined, itemId, expenseId: undefined },
    });
  });
  it('lets mobile users switch dimensions and select an analysis row by tap', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn();

    renderDashboard({ stats: populatedStats, onViewStateChange });

    expect(screen.queryByText('averagePerTrip')).not.toBeNull();
    const tripInsight = screen
      .getAllByRole('button', { name: 'filterInsight' })
      .find((button) => button.textContent?.includes('Tokyo'));
    expect(tripInsight).toBeDefined();
    await user.click(tripInsight!);
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      dimension: 'trip',
      detailFilters: { tripId: 'trip-1' },
    });

    await user.click(screen.getByRole('button', { name: 'dimensionTrip' }));
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      dimension: 'trip',
    });

    await user.click(screen.getByRole('button', { name: /food/ }));
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      detailFilters: { category: 'food', expenseId: undefined },
    });
  });

  it('uses insight cards to filter the related details and marks the active insight', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn();

    const { rerender, props } = renderDashboard({ stats: populatedStats, onViewStateChange });
    const categoryInsight = screen
      .getAllByRole('button', { name: 'filterInsight' })
      .find((button) => button.textContent?.includes('food'));
    expect(categoryInsight).toBeDefined();
    expect(categoryInsight!.getAttribute('aria-pressed')).toBe('false');

    await user.click(categoryInsight!);
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      dimension: 'category',
      detailFilters: { category: 'food' },
    });

    rerender(
      <StatsDashboard
        {...props}
        viewState={{ ...viewState, detailFilters: { category: 'food' } }}
        onViewStateChange={onViewStateChange}
      />
    );
    const selectedCategoryInsight = screen
      .getAllByRole('button', { name: 'filterInsight' })
      .find((button) => button.textContent?.includes('food'));
    expect(selectedCategoryInsight?.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: 'filteredExpenses' })).toHaveFocus();
    expect(screen.queryByText('Dinner')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'clearFilters' }));
    rerender(<StatsDashboard {...props} />);
    expect(categoryInsight).toHaveFocus();
  });

  it.each([true, false])(
    'moves focus with a narrow analysis row jump only (narrow=%s)',
    async (narrow) => {
      vi.stubGlobal('matchMedia', () => ({ matches: narrow }));
      const user = userEvent.setup();
      const { rerender, props } = renderDashboard({ stats: populatedStats });
      const row = screen.getByRole('button', { name: /food.*100%/ });
      await user.click(row);
      rerender(
        <StatsDashboard
          {...props}
          viewState={{ ...viewState, detailFilters: { category: 'food' } }}
        />
      );
      const heading = screen.getByRole('heading', { name: 'filteredExpenses' });
      expect(narrow ? heading : row).toHaveFocus();
    }
  );

  it('requests the next cursor page and sends sorting changes to the query owner', async () => {
    const user = userEvent.setup();
    const onLoadMoreExpenseDetails = vi.fn();
    const onExpenseSortChange = vi.fn();
    const details = Array.from({ length: 6 }, (_, index) => ({
      id: `expense-${index + 1}`,
      date: `2026-07-${String(index + 1).padStart(2, '0')}`,
      description: `Expense ${index + 1}`,
      amount: (index + 1) * 100,
      tripName: 'Tokyo',
      tripId: 'trip-1',
      category: 'food',
    }));
    const stats: StatsData = {
      ...populatedStats,
      categoryStats: [
        {
          category: 'food',
          total: 2100,
          count: details.length,
        },
      ],
      totalAmount: 2100,
      totalExpenses: details.length,
    };
    renderDashboard({
      stats,
      expenseDetails: details,
      expenseDetailsHasNextPage: true,
      onLoadMoreExpenseDetails,
      onExpenseSortChange,
    });

    expect(screen.queryByText('Expense 1')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'loadMoreExpenses' }));
    expect(onLoadMoreExpenseDetails).toHaveBeenCalledOnce();

    await user.selectOptions(screen.getByRole('combobox', { name: 'expenseSort' }), 'amountAsc');
    expect(onExpenseSortChange).toHaveBeenCalledWith('amountAsc');
  });

  it('renders the server-filtered intersection of trip and category details', () => {
    const stats: StatsData = {
      ...populatedStats,
      totalAmount: 1000,
      totalExpenses: 3,
    };

    renderDashboard({
      stats,
      expenseDetails: [
        {
          id: 'expense-1',
          date: '2026-07-12',
          description: 'Dinner',
          amount: 500,
          tripName: 'Tokyo',
          tripId: 'trip-1',
          category: 'food',
        },
      ],
      viewState: {
        ...viewState,
        detailFilters: { tripId: 'trip-1', category: 'food' },
      },
    });

    expect(screen.queryByText('Dinner')).not.toBeNull();
    expect(screen.queryByText('Osaka lunch')).toBeNull();
    expect(screen.queryByText('Tokyo train')).toBeNull();
  });

  it('explains advanced insights and applies their complete detail filters', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn();
    const details = [
      {
        id: 'flight',
        date: '2026-07-01',
        description: 'Flight',
        amount: 600,
        tripName: 'Tokyo',
        tripId: 'trip-1',
        category: 'transportation',
      },
      {
        id: 'meal-1',
        date: '2026-07-02',
        description: 'Lunch',
        amount: 150,
        tripName: 'Tokyo',
        tripId: 'trip-1',
        category: 'food',
      },
      {
        id: 'meal-2',
        date: '2026-07-03',
        description: 'Dinner',
        amount: 150,
        tripName: 'Tokyo',
        tripId: 'trip-1',
        category: 'food',
      },
      {
        id: 'hotel',
        date: '2026-07-04',
        description: 'Hotel',
        amount: 100,
        tripName: 'Tokyo',
        tripId: 'trip-1',
        category: 'accommodation',
      },
    ];
    const insightTripStats = [
      {
        tripId: 'trip-1',
        tripName: 'Tokyo',
        total: 1000,
        count: details.length,
        details,
      },
    ];
    const stats: StatsData = {
      ...populatedStats,
      tripStats: insightTripStats.map(({ tripId, tripName, total, count }) => ({
        tripId,
        tripName,
        total,
        count,
      })),
      totalAmount: 1000,
      totalExpenses: details.length,
    };
    stats.insights = generateStatsInsights({ tripStats: insightTripStats });

    const { rerender, props } = renderDashboard({
      stats,
      expenseDetails: details,
      onViewStateChange,
    });

    expect(screen.queryByText('advancedInsight.heading')).not.toBeNull();
    const calculationSummary = screen.getAllByText('advancedInsight.howCalculated')[0];
    await user.click(calculationSummary);
    expect(calculationSummary.closest('details')?.open).toBe(true);
    expect(screen.getAllByText('advancedInsight.concentrationCalculation')).not.toHaveLength(0);

    const detailButtons = screen.getAllByRole('button', {
      name: 'advancedInsight.viewDetailsLabel',
    });
    expect(detailButtons[0]).toHaveClass('h-auto', 'whitespace-normal');
    detailButtons[0].focus();
    await user.keyboard('{Enter}');
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      dimension: 'trip',
      detailFilters: {
        tripId: 'trip-1',
        category: undefined,
        tag: undefined,
        periodStart: undefined,
        periodEnd: undefined,
        expenseId: 'flight',
      },
    });

    const filtered = { ...props, viewState: onViewStateChange.mock.calls[0][0] };
    rerender(<StatsDashboard {...filtered} expenseDetails={[]} expenseDetailsLoading />);
    expect(
      screen
        .getAllByRole('button', { name: 'advancedInsight.viewDetailsLabel' })[0]
        .getAttribute('aria-pressed')
    ).toBe('true');
    const heading = screen.getByRole('heading', { name: 'filteredExpenses' });
    expect(heading).toHaveFocus();
    await user.tab();
    const sort = screen.getByRole('combobox', { name: 'expenseSort' });
    expect(sort).toHaveFocus();
    // Resolving the request must not move focus back from the user's next control.
    rerender(<StatsDashboard {...filtered} expenseDetails={[details[0]]} />);
    expect(sort).toHaveFocus();
    expect(screen.queryByText('Flight')).not.toBeNull();
    expect(screen.queryByText('Lunch')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'clearFilters' }));
    rerender(<StatsDashboard {...props} />);
    expect(detailButtons[0]).toHaveFocus();
  });
});
