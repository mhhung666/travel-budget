import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import userEvent from '@testing-library/user-event';
import TripStatsView from '@/components/stats/TripStatsView';
import type { TripStatsData } from '@/types';

vi.mock('@/components/stats/ExpenseHistogram', () => ({ default: () => <div>chart</div> }));
vi.mock('@/components/stats/MemberSpendRanking', () => ({ default: () => <div>ranking</div> }));

afterEach(cleanup);

const base: TripStatsData = {
  categoryStats: [],
  tagStats: [],
  totalAmount: 123,
  totalExpenses: 1,
  memberSpends: [],
  memberCount: 2,
  dayCount: 1,
  dayCountSource: 'expenseDates',
  avgPerPersonPerDay: 61.5,
  dailySpend: [],
};

describe('TripStatsView', () => {
  it('replaces two empty charts with one hint without dropping zero-spend itinerary days', () => {
    const stats = {
      ...base,
      memberCount: 1,
      totalExpenses: 0,
      totalAmount: 0,
      avgPerPersonPerDay: 0,
      dailySpend: [{ dayId: 'day', dayNumber: 1, title: 'Rest day', count: 0, total: 0 }],
    };
    const view = render(<TripStatsView stats={stats} />);
    expect(screen.getByRole('heading', { name: 'emptyTripTitle' })).toBeVisible();
    expect(screen.getByText('emptyTripDescription')).toBeVisible();
    expect(screen.getByText(/Rest day/)).toBeVisible();
    expect(screen.queryByText('chart')).toBeNull();
    expect(screen.queryByText('categoryStats')).toBeNull();
    // A zero total with a recorded entry is still data.
    view.rerender(<TripStatsView stats={{ ...stats, totalExpenses: 1 }} />);
    expect(screen.queryByText('emptyTripTitle')).toBeNull();
    expect(screen.getByText('chart')).toBeVisible();
    expect(screen.getByText('categoryStats')).toBeVisible();
  });

  it('collapses only equivalent solo metrics and retains a distinct daily average', () => {
    const solo = {
      ...base,
      memberCount: 1,
      avgPerPersonPerDay: 123,
      memberSpends: [{ userId: '1', name: 'Jo', paid: 123, share: 123 }],
    };
    const view = render(<TripStatsView stats={solo} />);
    expect(screen.getAllByText(/123/)).toHaveLength(1);
    expect(screen.queryByText('ranking')).toBeNull();
    expect(screen.queryByText('members')).toBeNull();
    expect(screen.queryByText('avgPerPersonPerDay')).toBeNull();
    view.rerender(<TripStatsView stats={{ ...solo, dayCount: 2, avgPerPersonPerDay: 61.5 }} />);
    expect(screen.getByText('soloDailyAverage')).toBeVisible();
    expect(screen.getByText(/61\.5/)).toBeVisible();
    view.rerender(<TripStatsView stats={base} />);
    expect(screen.getByText('ranking')).toBeVisible();
    expect(screen.getByText('avgPerPersonPerDay')).toBeVisible();
  });

  it('merges a matching solo day while keeping its name and the payment date separate', async () => {
    const user = userEvent.setup();
    const day = { dayId: 'd', dayNumber: 1, title: 'Tainan', count: 1, total: 123 };
    const expense = {
      id: '1',
      date: '2028-02-29',
      description: 'Lunch',
      amount: 123,
      tripName: 'Taiwan',
    };
    const food = { category: 'food', total: 123, count: 1, details: [expense] };
    const solo = {
      ...base,
      memberCount: 1,
      avgPerPersonPerDay: 123,
      dailySpend: [day],
      categoryStats: [food],
    };
    const view = render(<TripStatsView stats={solo} />);
    expect(screen.getByText(/Tainan/)).toBeVisible();
    expect(screen.getByText('daysFromExpenseDates')).toBeVisible();
    expect(screen.queryByText('dailySpend')).toBeNull();
    const trend = screen.getByText(/expenseHistogram/);
    expect(trend.querySelector('time')).toHaveAttribute('datetime', expense.date);
    expect(trend.closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText('chart')).not.toBeVisible();
    await user.click(trend);
    expect(screen.getByText('chart')).toBeVisible();

    // A different payment date does not imply a different itinerary day.
    view.rerender(
      <TripStatsView
        stats={{
          ...solo,
          totalExpenses: 2,
          dayCount: 2,
          avgPerPersonPerDay: 61.5,
          dailySpend: [{ ...day, count: 2 }],
          categoryStats: [
            {
              ...food,
              count: 2,
              details: [
                { ...expense, amount: 120 },
                { ...expense, amount: 3, id: '2', date: '2028-03-01' },
              ],
            },
          ],
        }}
      />
    );
    expect(screen.queryByText(/expenseHistogram/)).toBeNull();
    expect(screen.getByText('chart')).toBeVisible();
    expect(screen.getByText('soloDailyAverage')).toBeVisible();
    expect(screen.queryByText('dailySpend')).toBeNull();

    // Splits, missing links and days with zero spend must stay visible.
    view.rerender(
      <TripStatsView
        stats={{
          ...solo,
          dailySpend: [
            { ...day, count: 0, total: 0 },
            { ...day, dayId: null, dayNumber: null, title: '' },
          ],
        }}
      />
    );
    expect(screen.getByText('dailySpend')).toBeVisible();
    expect(screen.getByText('unlinkedDay')).toBeVisible();
    expect(screen.getByText(/Tainan/)).toBeVisible();
    view.rerender(<TripStatsView stats={{ ...solo, memberCount: 2 }} />);
    expect(screen.getByText('dailySpend')).toBeVisible();
    expect(screen.queryByText(/expenseHistogram/)).toBeNull();
  });

  it('explains an undated trip counts days from expense dates and keeps decimals', () => {
    render(<TripStatsView stats={base} />);
    expect(screen.getByText('daysFromExpenseDates')).toBeInTheDocument();
    expect(screen.getByText(/61\.5/)).toBeInTheDocument();
  });

  it('shows no note when the trip has its own dates', () => {
    render(<TripStatsView stats={{ ...base, dayCount: 5, dayCountSource: 'tripDates' }} />);
    expect(screen.queryByText('daysFromExpenseDates')).not.toBeInTheDocument();
  });
});

it('keeps the payment day and full description in the category and tag breakdowns', async () => {
  const user = userEvent.setup();
  const expense = {
    id: 'train',
    date: '2028-02-29',
    amount: 123,
    description: '新宿車站前往成田機場特快車指定席的補票費用 ABCD12345678901234567890123456789',
    tripName: '東京',
  };
  const shared = { count: 1, total: 123, details: [expense] };
  render(
    <TripStatsView
      stats={{
        ...base,
        categoryStats: [{ ...shared, category: 'transportation' }],
        tagStats: [{ ...shared, tag: 'Suica' }],
      }}
    />
  );
  const dateLabel = new Date(2028, 1, 29).toLocaleDateString('zh-TW');
  for (const name of [/transportation/, /Suica/]) {
    const toggle = screen.getByRole('button', { name });
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText(dateLabel)).toHaveAttribute('datetime', expense.date);
    expect(screen.getByText(expense.description)).toBeVisible();
    await user.keyboard('{Enter}');
    expect(screen.queryByText(expense.description)).toBeNull();
  }
});
