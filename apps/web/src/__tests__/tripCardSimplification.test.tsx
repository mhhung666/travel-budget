import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TripCard from '@/components/trips/TripCard';
import { TripsPageSkeleton } from '@/components/skeletons';
import { cardDates, cardNumber } from '@/components/trips/tripCardFormat';
import { defaultTripView, matchesTripView } from '@/lib/tripListOrder';
import type { TripWithMembers } from '@/types';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const trip: TripWithMembers = {
  id: 'a',
  hash_code: 'abcdef',
  name: '完整旅行名稱 '.repeat(20),
  description: null,
  start_date: '2020-01-01',
  end_date: '2020-01-03',
  destination_location: null,
  created_at: '2020-01-01',
  archived_at: null,
  budget: { total: 999, categories: [] },
  legacy_budget: null,
  currency_settings: null,
  member_count: 3,
  my_spent: 27897.92,
  my_balance: 0,
  ledger: { baseCurrency: 'TWD', moneyScale: 2 },
};
it('shows the same destination visually and on the link, with an explicit empty state', () => {
  const card = (data: TripWithMembers) => <TripCard trip={data} onCopyCode={vi.fn()} />;
  const { rerender } = render(card({ ...trip, name: '南部' }));
  expect(screen.getByText('card.destinationUnset')).toBeVisible();
  expect(screen.getByRole('link', { name: /card.openTrip/ })).toHaveAccessibleName(
    /card.destinationUnset/
  );
  const area = { day_number: 2, name: '臺南市', names: { en: 'Tainan', zh: '臺南市' } };
  const south = { ...trip, name: '南部', itinerary_area: area };
  rerender(card(south));
  expect(screen.getByText('card.itineraryArea')).toBeVisible();
  expect(screen.queryByText('card.destinationUnset')).toBeNull();
  for (const search of ['Tainan', '台南'])
    expect(matchesTripView([south], { ...defaultTripView, search })).toEqual([south]);
  const ski = {
    ...south,
    name: '滑雪',
    archived_at: '2026-01-01',
    destination_location: {
      name: 'Japan',
      display_name: 'Japan',
      names: { zh: '日本' },
      lat: 36,
      lon: 138,
    },
  };
  rerender(card(ski));
  expect(screen.getByText('日本')).toBeVisible();
  expect(screen.getByRole('link', { name: /card.openTrip/ })).toHaveAccessibleName(/日本/);
  expect(screen.queryByText('card.itineraryArea')).toBeNull();
  expect(matchesTripView([ski], { ...defaultTripView, search: '臺南' })).toEqual([]);
});
it('adds an estimate exclusively to my share and keeps the settlement amount in the ledger', () => {
  render(
    <TripCard
      trip={{ ...trip, my_spent: 100, my_balance: -48 }}
      estimate={{ amount: 3.13, currency: 'USD' }}
      onCopyCode={vi.fn()}
    />
  );
  expect(screen.getByText('≈ 3.13 USD')).toBeVisible();
  expect(screen.getByText('48 TWD')).toBeVisible();
  expect(screen.getByRole('link', { name: /100 TWD ≈ 3.13 USD, card.pay: 48 TWD/ })).toBeVisible();
});
it('wraps an unbroken trip name and exposes the full name on the link', () => {
  const name = '跨年旅行與老朋友相聚'.repeat(8);
  render(<TripCard trip={{ ...trip, name }} onCopyCode={vi.fn()} />);
  expect(screen.getByRole('heading', { name })).toHaveClass('[overflow-wrap:anywhere]');
  const link = screen.getByRole('link', { name: /card.openTrip/ });
  expect(link).toHaveAccessibleName(new RegExp(name));
  expect(link).toHaveAttribute('title', name);
});

it('zero balance omits a second number and list budget without changing primary navigation', () => {
  render(<TripCard trip={trip} onCopyCode={vi.fn()} onQuickExpense={vi.fn()} />);
  expect(screen.getAllByText(/TWD/)).toHaveLength(1);
  expect(screen.getByText('27,897.92 TWD')).toBeVisible();
  expect(screen.queryByText(/NT\$/)).toBeNull();
  expect(screen.queryByText('card.budget')).toBeNull();
  expect(screen.getByText('card.noBalance')).toBeVisible();
  const main = screen.getByRole('link', { name: /card.openTrip/ });
  expect(main).toHaveAccessibleName(/27,897.92 TWD/);
  expect(within(main).queryByRole('button')).toBeNull();
  expect(screen.getByRole('button', { name: 'card.quickExpense' })).toHaveClass('min-h-12');
});
it.each([0.01, -0.06])(
  'small nonzero balance %s keeps its amount, direction and settlement shortcut',
  (balance) => {
    render(<TripCard trip={{ ...trip, my_balance: balance }} onCopyCode={vi.fn()} />);
    expect(screen.getByText(balance > 0 ? 'card.receive' : 'card.pay')).toBeVisible();
    expect(screen.getByText(`${Math.abs(balance)} TWD`)).toBeVisible();
    expect(screen.getByRole('link', { name: 'card.viewSettlement' })).toHaveAttribute(
      'href',
      '/trips/abcdef/settlement'
    );
  }
);
it.each(['2020-01-03', '2099-01-03', null])(
  'archived cards keep truthful phase (%s), open hint and no shortcuts',
  (end) => {
    render(
      <TripCard
        trip={{
          ...trip,
          start_date: end ? `${end.slice(0, 4)}-01-01` : null,
          end_date: end,
          archived_at: '2026-01-01',
        }}
        onCopyCode={vi.fn()}
        onQuickExpense={vi.fn()}
      />
    );
    const status = screen.getByText(/tabArchived/);
    expect(status.tagName).toBe('SPAN');
    if (end === '2020-01-03') expect(status.textContent).toBe('tabArchived');
    else expect(status.textContent).toContain('card.phase.');
    expect(screen.queryByText('card.quickExpense')).toBeNull();
    expect(screen.getByText('card.openTrip')).toBeVisible();
  }
);
it.each(['zh', 'zh-CN', 'en', 'jp'])(
  'card dates and money keep exact date-only endpoints and fractional amounts in %s',
  (locale) => {
    expect(cardNumber(999999999999.01, locale)).toBe('999,999,999,999.01');
    expect(cardNumber(0.01, locale)).toBe('0.01');
    expect(cardDates('2027-01-12', '2027-01-12', locale)?.match(/2027/g)).toHaveLength(1);
    expect(cardDates('2027-01-12', '2027-01-18', locale)?.match(/2027/g)).toHaveLength(1);
    const cross = cardDates('2026-12-31', '2027-01-01', locale);
    expect(cross).toContain('2026');
    expect(cross).toContain('2027');
    expect(cardDates(null, '2027-01-01', locale)).toBeNull();
  }
);
it('uses the same share row and action column for all balances, including settled and archived trips', () => {
  const rows = [
    { ...trip, my_balance: 0, start_date: null, end_date: null },
    { ...trip, my_balance: -10 },
    { ...trip, my_balance: 35 },
    { ...trip, my_balance: 0 },
    { ...trip, my_balance: 12, archived_at: '2026-01-01' },
  ];
  const { container } = render(
    <>
      {rows.map((row, index) => (
        <TripCard
          key={index}
          trip={{ ...row, id: String(index) }}
          onCopyCode={vi.fn()}
          onQuickExpense={vi.fn()}
        />
      ))}
    </>
  );
  const summaries = Array.from(container.querySelectorAll('[data-trip-summary]'));
  expect(summaries).toHaveLength(rows.length);
  const slot = summaries[0].parentElement!.nextElementSibling!;
  expect(slot).toBeVisible();
  for (const [index, summary] of summaries.entries()) {
    const share = summary.firstElementChild!;
    expect(share.querySelector('dt')).toHaveTextContent('card.myShare');
    expect(share.querySelector('dd')).toHaveTextContent('27,897.92 TWD');
    expect(summary.children.length).toBe(index === 0 ? 1 : 2);
    const action = summary.parentElement!.nextElementSibling;
    if (rows[index].archived_at) expect(action).toBeNull();
    else expect(action?.className).toBe(slot.className);
  }
});
it('skeletons use the card slots, retain page chrome, hide unknown counts and have no controls or animation', () => {
  const { container } = render(<TripsPageSkeleton archived count={2} />);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status')).toHaveAccessibleName('card.loading');
  expect(screen.getByRole('status')).toHaveAttribute('data-immediate');
  expect(container.querySelector('h1')).toHaveTextContent('title');
  expect(container.querySelectorAll('[data-trip-card-skeleton]')).toHaveLength(2);
  expect(container.querySelectorAll('[data-trip-summary]')).toHaveLength(2);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(container.textContent).not.toContain('(0)');
  expect(container.querySelectorAll('.animate-pulse:not(.animate-none)')).toHaveLength(0);
  for (const card of container.querySelectorAll('[data-trip-card-skeleton]')) {
    expect(card).toHaveAttribute('aria-hidden', 'true');
    expect(card).toHaveClass('rounded-[14px]');
    expect(card.querySelectorAll('.h-12.w-24')).toHaveLength(0);
  }
});
