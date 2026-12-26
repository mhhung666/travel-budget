import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TripList from '@/components/trips/TripList';
import type { TripWithMembers } from '@/types';

const makeTrip = (id: string, overrides: Partial<TripWithMembers> = {}): TripWithMembers => ({
  id,
  hash_code: `code${id}`,
  name: `Trip ${id}`,
  description: null,
  start_date: null,
  end_date: null,
  destination_location: null,
  created_at: '2026-01-01T00:00:00.000Z',
  archived_at: null,
  budget: null,
  legacy_budget: null,
  currency_settings: null,
  member_count: 2,
  my_spent: 0,
  my_balance: 0,
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-10T12:00:00'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('announces an unscheduled trip once and still shows a one-sided date range', () => {
  const trips = [makeTrip('empty'), makeTrip('start', { start_date: '2026-07-20' })];
  render(<TripList trips={trips} onCopyCode={vi.fn()} />);
  const card = within(screen.getByText('Trip empty').closest<HTMLElement>('[data-trip-card]')!);
  expect(card.getByText('card.phase.unscheduled')).toBeInTheDocument();
  expect(card.queryByText('noDateGroup')).toBeNull();
  expect(card.getByRole('link', { name: /card.openTrip/ })).not.toHaveAccessibleName(/noDateGroup/);
  expect(screen.getByText(/card.partialDates/)).toBeInTheDocument();
});

it('pins ongoing then soonest upcoming trips and shows each card status', async () => {
  const onQuickExpense = vi.fn();
  // getTrips 的既有排序：出發日新到舊
  const trips = [
    makeTrip('far', { start_date: '2026-12-01', end_date: '2026-12-05' }),
    makeTrip('soon', {
      start_date: '2026-07-20',
      end_date: '2026-07-25',
      my_spent: 1200,
      budget: { total: 30000, categories: [] },
    }),
    makeTrip('now', { start_date: '2026-07-08', end_date: '2026-07-12', my_spent: 500 }),
    makeTrip('owed', {
      start_date: '2026-05-01',
      end_date: '2026-05-05',
      my_spent: 800,
      my_balance: -300,
    }),
  ];
  render(<TripList trips={trips} onCopyCode={vi.fn()} onQuickExpense={onQuickExpense} />);

  const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
  expect(headings).toEqual([
    'currentGroup',
    'Trip now',
    'Trip soon',
    'Trip far',
    '2026',
    'Trip owed',
  ]);

  expect(screen.getByText('card.phase.ongoing')).toBeInTheDocument();
  expect(screen.getAllByText('card.phase.upcoming')).toHaveLength(2);
  expect(screen.getByText('card.phase.past')).toBeInTheDocument();
  expect(screen.queryByText('card.budget')).toBeNull();
  expect(screen.getByText('card.pay')).toBeInTheDocument();

  // 待結算的卡片把「記一筆」換成「查看結算」
  const owedCard = screen.getByText('Trip owed').closest('[data-trip-card]')!;
  expect(
    within(owedCard as HTMLElement).getByRole('link', { name: /card.viewSettlement/ })
  ).toHaveAttribute('href', '/trips/codeowed/settlement');
  expect(
    within(owedCard as HTMLElement).queryByRole('button', { name: /card.quickExpense/ })
  ).toBeNull();

  const nowCard = screen.getByText('Trip now').closest('[data-trip-card]') as HTMLElement;
  await userEvent.setup().click(within(nowCard).getByRole('button', { name: /card.quickExpense/ }));
  expect(onQuickExpense).toHaveBeenCalledWith(trips[2]);
  const main = within(nowCard).getByRole('link', { name: /card.openTrip/ });
  expect(main).toHaveAttribute('href', '/trips/codenow');
  expect(within(main).queryByRole('button')).toBeNull();
  expect(within(nowCard).queryByRole('link', { name: /card.viewItinerary/ })).toBeNull();
});
