import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import userEvent from '@testing-library/user-event';
import TripStatsView from '@/components/stats/TripStatsView';
import type { TripStatsData } from '@/types';

vi.mock('@/components/stats/ExpenseHistogram', () => ({ default: () => null }));
vi.mock('@/components/stats/MemberSpendRanking', () => ({ default: () => null }));
vi.mock('@/components/stats/DailySpendCard', () => ({ default: () => null }));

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
