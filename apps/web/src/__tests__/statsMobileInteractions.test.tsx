import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DateRangeFilter from '@/components/stats/DateRangeFilter';
import ExpenseHistogram from '@/components/stats/ExpenseHistogram';
import type { CategoryStat, StatsTimelineData } from '@/types';

vi.mock('recharts', () => ({
  BarChart: ({
    children,
    width,
    height,
  }: {
    children: React.ReactNode;
    width: number;
    height: number;
  }) => (
    <div data-testid="plot" style={{ width, height }}>
      {children}
    </div>
  ),
  Bar: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Cell: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const t = (key: string) => key;

describe('personal statistics mobile date controls', () => {
  it('keeps every preset keyboard-operable with a mobile-sized touch target', async () => {
    const user = userEvent.setup();
    const onStartDateChange = vi.fn();
    const onEndDateChange = vi.fn();
    const onPresetChange = vi.fn();

    render(
      <DateRangeFilter
        startDate="2026-07-01"
        endDate="2026-07-31"
        onStartDateChange={onStartDateChange}
        onEndDateChange={onEndDateChange}
        onYearSelect={vi.fn()}
        preset={null}
        onPresetChange={onPresetChange}
        t={t}
      />
    );

    const preset = screen.getByRole('button', { name: 'last30Days' });
    expect(preset.className).toContain('min-h-11');
    preset.focus();
    await user.keyboard('{Enter}');
    expect(onPresetChange).toHaveBeenCalledWith('last30');
    expect(onStartDateChange).not.toHaveBeenCalled();
    expect(onEndDateChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'allTime' }));
    expect(onPresetChange).toHaveBeenLastCalledWith('all');
  });

  it('keeps the chosen preset when January gives month and year the same dates', () => {
    render(
      <DateRangeFilter
        startDate="2026-01-01"
        endDate="2026-01-14"
        preset="year"
        onStartDateChange={vi.fn()}
        onEndDateChange={vi.fn()}
        onYearSelect={vi.fn()}
        onPresetChange={vi.fn()}
        t={t}
      />
    );
    expect(screen.getByRole('button', { name: 'thisYear' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'thisMonth' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('labels custom date inputs and stacks them for narrow viewports', () => {
    const onStartDateChange = vi.fn();
    const onEndDateChange = vi.fn();

    render(
      <DateRangeFilter
        startDate="2026-07-01"
        endDate="2026-07-31"
        onStartDateChange={onStartDateChange}
        onEndDateChange={onEndDateChange}
        onYearSelect={vi.fn()}
        preset={null}
        onPresetChange={vi.fn()}
        t={t}
      />
    );

    fireEvent.change(screen.getByLabelText('startDate'), { target: { value: '2026-07-05' } });
    fireEvent.change(screen.getByLabelText('endDate'), { target: { value: '2026-07-20' } });
    expect(onStartDateChange).toHaveBeenCalledWith('2026-07-05');
    expect(onEndDateChange).toHaveBeenCalledWith('2026-07-20');
    expect(screen.getByLabelText('startDate').closest('.grid')?.className).toContain('grid-cols-1');
  });

  it('marks all time as selected when the date range is empty', () => {
    render(
      <DateRangeFilter
        startDate=""
        endDate=""
        onStartDateChange={vi.fn()}
        onEndDateChange={vi.fn()}
        onYearSelect={vi.fn()}
        preset="all"
        onPresetChange={vi.fn()}
        t={t}
      />
    );

    expect(screen.getByRole('button', { name: 'allTime' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
  });
});

const categoryStats: CategoryStat[] = [
  {
    category: 'food',
    total: 300,
    count: 2,
    details: [
      {
        id: 'expense-1',
        date: '2026-07-01',
        description: 'Breakfast',
        amount: 100,
        tripName: 'Tokyo',
      },
      {
        id: 'expense-2',
        date: '2026-07-02',
        description: 'Dinner',
        amount: 200,
        tripName: 'Tokyo',
      },
    ],
  },
];
const serverTimeline: StatsTimelineData = {
  interval: 'day',
  dataPoints: [
    {
      startDate: '2026-07-01',
      endDate: '2026-07-01',
      amount: 100,
      count: 1,
    },
    {
      startDate: '2026-07-02',
      endDate: '2026-07-02',
      amount: 200,
      count: 1,
    },
  ],
  totalAmount: 300,
  totalCount: 2,
};

describe('personal statistics mobile chart controls', () => {
  it('sizes a page for the widest formatted value and preserves the date position on amount changes', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const chart = (formatCurrency: (amount: number) => string) => (
      <ExpenseHistogram
        categoryStats={categoryStats}
        startDate="2026-07-01"
        endDate="2026-07-12"
        formatCurrency={formatCurrency}
        locale="zh"
        t={t}
      />
    );
    const view = render(chart(String));
    const dates = screen.getByRole('region', { name: 'chartData' });
    Object.defineProperty(dates, 'clientWidth', { value: 360 });
    const value = dates.children[2].querySelector('span:last-child')!;
    Object.defineProperty(value, 'scrollWidth', {
      get: () => (value.textContent?.length ?? 0) * 9,
    });
    fireEvent.resize(window);
    const initial = dates.style.gridAutoColumns;
    dates.scrollLeft = 360;
    view.rerender(chart(() => '≈ NT$1,234,567.89'));
    expect(dates.style.gridAutoColumns).not.toBe(initial);
    expect(dates.scrollLeft).toBe(360);
    expect(value).toHaveTextContent('≈ NT$1,234,567.89');
  });

  it('visits the whole year in one Tab stop and only filters on activation', async () => {
    const user = userEvent.setup();
    const onPeriodSelect = vi.fn();
    const chart = (startDate: string) => (
      <>
        <ExpenseHistogram
          categoryStats={categoryStats}
          startDate={startDate}
          endDate="2026-12-31"
          interval="day"
          formatCurrency={String}
          locale="en"
          t={t}
          onPeriodSelect={onPeriodSelect}
        />
        <button type="button">Next filter</button>
      </>
    );
    const { rerender } = render(chart('2026-01-01'));
    const plot = screen.getByRole('region', { name: 'expenseHistogram' });
    const row = screen.getByRole('toolbar', { name: 'chartData' });
    expect(row).toHaveAccessibleDescription('chartKeyboardHint');
    const dates = row.querySelectorAll('button');
    expect(dates).toHaveLength(365);
    expect(Array.from(dates).filter((date) => date.tabIndex === 0)).toEqual([dates[0]]);

    plot.focus();
    await user.tab();
    expect(dates[0]).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowRight}');
    expect(dates[1]).toHaveFocus();
    await user.keyboard('{End}{ArrowRight}');
    expect(dates[364]).toHaveFocus();
    await user.tab();
    expect(screen.getByText('Next filter')).toHaveFocus();
    await user.tab({ shift: true });
    expect(dates[364]).toHaveFocus();
    await user.keyboard('{Home}{ArrowRight}{ArrowLeft}');
    expect(dates[0]).toHaveFocus();
    expect(onPeriodSelect).not.toHaveBeenCalled();
    await user.keyboard('{End}{Enter}');
    expect(onPeriodSelect).toHaveBeenCalledWith({ startDate: '2026-12-31', endDate: '2026-12-31' });

    rerender(chart('2026-12-01'));
    const month = screen.getByRole('toolbar', { name: 'chartData' });
    expect(month.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
    expect(month.firstElementChild).toHaveAttribute('tabindex', '0');
  });

  it('starts on a bookmarked date and keeps the last focused button across refreshes', async () => {
    const user = userEvent.setup();
    const onPeriodSelect = vi.fn();
    const props = {
      startDate: '2026-07-01',
      endDate: '2026-07-02',
      selectedPeriod: { startDate: '2026-07-02', endDate: '2026-07-02' },
      timeline: serverTimeline,
      formatCurrency: String,
      locale: 'en',
      t,
      onPeriodSelect,
    };
    const { rerender } = render(<ExpenseHistogram {...props} />);
    const row = screen.getByRole('toolbar', { name: 'chartData' });
    const [first, second] = row.querySelectorAll('button');
    expect(second).toHaveAttribute('tabindex', '0');
    expect(second).toHaveAttribute('aria-pressed', 'true');
    second.focus();
    await user.keyboard(' ');
    expect(onPeriodSelect).toHaveBeenLastCalledWith(null);
    await user.click(first);
    rerender(<ExpenseHistogram {...props} timeline={{ ...serverTimeline }} metric="count" />);
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute('tabindex', '0');
    expect(second).toHaveAttribute('tabindex', '-1');
  });

  it('resets both scroll positions only when the displayed dates or interval change', () => {
    const props = {
      startDate: '2026-07-01',
      endDate: '2026-07-31',
      interval: 'day' as const,
      categoryStats,
      formatCurrency: String,
      locale: 'zh-TW',
      t,
      onPeriodSelect: vi.fn(),
    };
    const { rerender } = render(<ExpenseHistogram {...props} />);
    const plot = screen.getByRole('region', { name: 'expenseHistogram' });
    const dates = screen.getByLabelText('chartData');
    const scroll = () => {
      plot.scrollLeft = 280;
      dates.scrollLeft = 240;
    };
    scroll();
    rerender(
      <ExpenseHistogram
        {...props}
        categoryStats={[...categoryStats]}
        metric="count"
        selectedPeriod={{ startDate: '2026-07-12', endDate: '2026-07-12' }}
      />
    );
    expect([plot.scrollLeft, dates.scrollLeft]).toEqual([280, 240]);

    for (const change of [
      { startDate: '2026-07-02' },
      { startDate: '2026-07-02', endDate: '2026-08-01' },
      {},
      { interval: 'week' as const },
    ]) {
      scroll();
      rerender(<ExpenseHistogram {...props} {...change} />);
      expect([plot.scrollLeft, dates.scrollLeft]).toEqual([0, 0]);
    }
  });

  it('supports tap selection, deselection, metric changes, and interval changes', async () => {
    const user = userEvent.setup();
    const onMetricChange = vi.fn();
    const onIntervalChange = vi.fn();
    const onPeriodSelect = vi.fn();

    const { rerender } = render(
      <ExpenseHistogram
        categoryStats={[]}
        timeline={serverTimeline}
        startDate="2026-07-01"
        endDate="2026-07-07"
        formatCurrency={(amount) => `$${amount}`}
        t={t}
        locale="zh-TW"
        metric="amount"
        interval="day"
        onMetricChange={onMetricChange}
        onIntervalChange={onIntervalChange}
        onPeriodSelect={onPeriodSelect}
      />
    );

    await user.click(screen.getByRole('button', { name: 'countMetric' }));
    expect(onMetricChange).toHaveBeenCalledWith('count');
    await user.click(screen.getByRole('button', { name: 'intervalWeek' }));
    expect(onIntervalChange).toHaveBeenCalledWith('week');

    const firstPoint = screen
      .getAllByRole('button', { pressed: false })
      .find((button) => button.textContent?.includes('$100'));
    expect(firstPoint).toBeDefined();
    await user.click(firstPoint!);
    expect(onPeriodSelect).toHaveBeenCalledWith({
      startDate: '2026-07-01',
      endDate: '2026-07-01',
    });

    rerender(
      <ExpenseHistogram
        categoryStats={[]}
        timeline={serverTimeline}
        startDate="2026-07-01"
        endDate="2026-07-07"
        formatCurrency={(amount) => `$${amount}`}
        t={t}
        locale="zh-TW"
        metric="amount"
        interval="day"
        selectedPeriod={{ startDate: '2026-07-01', endDate: '2026-07-01' }}
        onMetricChange={onMetricChange}
        onIntervalChange={onIntervalChange}
        onPeriodSelect={onPeriodSelect}
      />
    );
    await user.click(screen.getByText('$100').closest('button')!);
    expect(onPeriodSelect).toHaveBeenLastCalledWith(null);
    expect(
      (screen.getByRole('button', { name: 'intervalMonth' }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('lets a trip switch metrics and intervals locally and explains unavailable periods', async () => {
    const user = userEvent.setup();
    const chart = (endDate: string) => (
      <ExpenseHistogram
        categoryStats={categoryStats}
        startDate="2026-07-01"
        endDate={endDate}
        formatCurrency={(amount) => `$${amount}`}
        t={t}
        locale="zh-TW"
      />
    );
    const view = render(chart('2026-07-03'));
    const week = screen.getByRole('button', { name: 'intervalWeek' });
    expect(week).toBeDisabled();
    expect(week).toHaveAccessibleDescription('intervalShort');
    const count = screen.getByRole('button', { name: 'countMetric' });
    await user.click(count);
    expect(count).toHaveAttribute('aria-pressed', 'true');
    const data = screen.getByRole('region', { name: 'chartData' });
    expect(data.textContent).not.toContain('$');
    expect(data.querySelector('button')).toBeNull();
    view.rerender(chart('2026-07-07'));
    await user.click(week);
    expect(week).toHaveAttribute('aria-pressed', 'true');
    expect(data.childElementCount).toBe(1);
    expect(screen.getByRole('button', { name: 'intervalMonth' })).toHaveAccessibleDescription(
      'intervalMonthly'
    );
    view.rerender(chart('2027-07-03'));
    expect(screen.getByRole('button', { name: 'intervalDay' })).toHaveAccessibleDescription(
      'intervalLong'
    );
  });

  it('fits both ends of a monthly plot on a phone without squeezing long ranges or the date cards', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const chart = (startDate: string) => (
      <ExpenseHistogram
        categoryStats={categoryStats}
        startDate={startDate}
        endDate="2027-01-31"
        interval="month"
        formatCurrency={String}
        locale="zh-TW"
        t={t}
      />
    );
    const view = render(chart('2025-10-01'));
    const plot = screen.getByRole('region', { name: 'expenseHistogram' });
    const dates = screen.getByRole('region', { name: 'chartData' });
    let width = 340;
    Object.defineProperty(plot, 'clientWidth', { get: () => width });
    Object.defineProperty(dates, 'clientWidth', { get: () => width });
    Object.defineProperty(dates, 'scrollWidth', { get: () => dates.childElementCount * 110 });
    for (width of [340, 270]) {
      fireEvent.resize(window);
      expect(screen.getByTestId('plot')).toHaveStyle({ width: width + 'px' });
      expect(plot).not.toHaveAttribute('aria-describedby');
      expect(dates).toHaveAccessibleDescription('chartDateScrollHint');
    }
    view.rerender(chart('2024-03-01'));
    expect(screen.getByTestId('plot')).toHaveStyle({ width: 35 * 24 + 'px' });
    expect(plot).toHaveAccessibleDescription('chartScrollHint');
  });

  it('describes overflow only while the plot or date row exceeds its own viewport', async () => {
    const observers = new Set<() => void>();
    const resize = () =>
      act(async () => {
        observers.forEach((measure) => measure());
        await new Promise(requestAnimationFrame);
      });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private callback: () => void) {}
        observe() {
          observers.add(this.callback);
        }
        disconnect() {
          observers.delete(this.callback);
        }
      }
    );
    const chart = (endDate: string) => (
      <ExpenseHistogram
        categoryStats={categoryStats}
        startDate="2026-07-01"
        endDate={endDate}
        formatCurrency={String}
        t={t}
        locale="zh-TW"
      />
    );
    const view = render(chart('2026-07-31'));
    const region = screen.getByRole('region', { name: 'expenseHistogram' });
    const dates = screen.getByRole('region', { name: 'chartData' });
    let width = 320;
    Object.defineProperty(region, 'clientWidth', { get: () => width });
    Object.defineProperty(dates, 'clientWidth', { get: () => width });
    Object.defineProperty(dates, 'scrollWidth', {
      get: () => Math.max(width, dates.childElementCount * 90),
    });
    expect(region).not.toHaveAttribute('aria-describedby');
    await resize();
    expect(screen.getByText('chartScrollHint')).toBeVisible();
    expect(region).toHaveAccessibleDescription('chartScrollHint');
    expect(dates).toHaveAccessibleDescription('chartDateScrollHint');
    view.rerender(chart('2026-07-03'));
    expect(screen.queryByText('chartScrollHint')).toBeNull();
    expect(region).not.toHaveAttribute('aria-describedby');
    expect(dates).not.toHaveAttribute('aria-describedby');
    view.rerender(chart('2026-07-31'));
    expect(region).toHaveAccessibleDescription('chartScrollHint');
    width = 31 * 24;
    await resize();
    expect(screen.queryByText('chartScrollHint')).toBeNull();
    expect(dates).toHaveAccessibleDescription('chartDateScrollHint');
    width = 31 * 90;
    await resize();
    expect(dates).not.toHaveAttribute('aria-describedby');
    view.unmount();
    expect(observers.size).toBe(0);
  });

  it.each([true, false])(
    'pages the date row independently of a plot that fits (interactive=%s)',
    (interactive) => {
      vi.stubGlobal('ResizeObserver', undefined);
      const select = vi.fn();
      const chart = (endDate: string) => (
        <ExpenseHistogram
          categoryStats={categoryStats}
          startDate="2026-07-01"
          endDate={endDate}
          formatCurrency={String}
          locale="en"
          t={t}
          onPeriodSelect={interactive ? select : undefined}
        />
      );
      const view = render(chart('2026-07-12'));
      const plot = screen.getByRole('region', { name: 'expenseHistogram' });
      const dates = screen.getByRole(interactive ? 'toolbar' : 'region', { name: 'chartData' });
      Object.defineProperty(plot, 'clientWidth', { value: 360 });
      Object.defineProperty(dates, 'clientWidth', { value: 360 });
      let contentWidth = 920;
      Object.defineProperty(dates, 'scrollWidth', { get: () => contentWidth });
      fireEvent.resize(window);
      expect(screen.queryByText('chartScrollHint')).toBeNull();
      expect(screen.getByText('chartDateScrollHint')).toBeVisible();
      expect(dates).toHaveAccessibleDescription(
        interactive ? 'chartDateScrollHint chartKeyboardHint' : 'chartDateScrollHint'
      );
      const previous = screen.getByRole('button', { name: 'chartEarlierPeriods' });
      const next = screen.getByRole('button', { name: 'chartLaterPeriods' });
      expect(previous).toBeDisabled();
      expect(next).toBeEnabled();
      expect(next).toHaveAttribute('aria-controls', dates.id);
      fireEvent.click(next);
      expect(dates.scrollLeft).toBeGreaterThan(0);
      fireEvent.scroll(dates);
      expect(previous).toBeEnabled();
      expect(next).toBeEnabled();
      dates.scrollLeft = contentWidth - dates.clientWidth;
      fireEvent.scroll(dates);
      expect(next).toBeDisabled();
      fireEvent.click(previous);
      expect(dates.scrollLeft).toBeLessThan(contentWidth - dates.clientWidth);
      expect(plot.scrollLeft).toBe(0);
      expect(select).not.toHaveBeenCalled();
      view.rerender(chart('2026-07-11'));
      expect(previous).toBeDisabled();
      expect(dates.scrollLeft).toBe(0);
      contentWidth = 360;
      fireEvent.resize(window);
      expect(screen.queryByText('chartDateScrollHint')).toBeNull();
      expect(previous).not.toBeInTheDocument();
      expect(next).not.toBeInTheDocument();
      // A touch bounce at either edge must not recreate controls for a row that fits.
      for (const offset of [-12, 12]) {
        dates.scrollLeft = offset;
        fireEvent.scroll(dates);
        expect(screen.queryByText('chartDateScrollHint')).toBeNull();
      }
      if (interactive) expect(dates).toHaveAccessibleDescription('chartKeyboardHint');
      else expect(dates).not.toHaveAttribute('aria-describedby');
    }
  );

  it('waits for a measurable viewport and sizes the plot even without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    render(
      <ExpenseHistogram
        categoryStats={categoryStats}
        startDate="2026-07-01"
        endDate="2026-07-31"
        formatCurrency={String}
        t={t}
        locale="zh-TW"
      />
    );
    const region = screen.getByRole('region', { name: 'expenseHistogram' });
    expect(screen.queryByTestId('plot')).toBeNull();
    expect(screen.getByRole('region', { name: 'chartData' })).toBeVisible();
    let width = 320;
    Object.defineProperty(region, 'clientWidth', { get: () => width });
    fireEvent.resize(window);
    expect(screen.getByTestId('plot')).toHaveStyle({ width: '744px', height: '320px' });
    width = 960;
    fireEvent.resize(window);
    expect(screen.getByTestId('plot')).toHaveStyle({ width: '960px', height: '320px' });
    width = 0;
    fireEvent.resize(window);
    expect(screen.queryByTestId('plot')).toBeNull();
  });

  it('exposes horizontally scrollable chart regions to touch and keyboard users', () => {
    render(
      <ExpenseHistogram
        categoryStats={categoryStats}
        startDate="2026-07-01"
        endDate="2026-07-31"
        formatCurrency={(amount) => `$${amount}`}
        t={t}
        locale="zh-TW"
      />
    );

    const chartRegion = screen.getByRole('region', { name: 'expenseHistogram' });
    const dataRegion = screen.getByRole('region', { name: 'chartData' });
    expect(screen.getByLabelText('metric').className).toContain('grid-cols-2');
    expect(screen.getByLabelText('interval').className).toContain('grid-cols-3');
    for (const region of [chartRegion, dataRegion]) {
      expect(region.getAttribute('tabindex')).toBe('0');
      expect(region.className).toContain('touch-pan-x');
      expect(region.className).toContain('overflow-x-auto');
    }
  });
});
