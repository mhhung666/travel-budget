import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import TripCard from '@/components/trips/TripCard';
import type { TripWithMembers } from '@/types';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import en from '@/i18n/messages/en.json';
import jp from '@/i18n/messages/jp.json';
import { expectNoSeriousAxeViolations } from '@/test/axe';
vi.unmock('next-intl');
afterEach(cleanup);
const trip: TripWithMembers = {
  id: '65a000000000000000000001',
  hash_code: 'abcdef',
  name: '同名長旅行 '.repeat(30).trim(),
  description: 'private description',
  start_date: null,
  end_date: '2020-01-03',
  destination_location: null,
  created_at: '2020-01-01T00:00:00.000Z',
  archived_at: null,
  budget: null,
  legacy_budget: null,
  currency_settings: null,
  member_count: 4,
  my_spent: 99999999.01,
  my_balance: -0.01,
  ledger: { baseCurrency: 'JPY', moneyScale: 2 },
};
it.each([
  ['zh', zh],
  ['zh-CN', cn],
  ['en', en],
  ['jp', jp],
] as const)(
  'shows dates, place, phase and personal accounting in %s, with keyboard-safe siblings',
  async (locale, messages) => {
    const renderCard = (data: TripWithMembers) => (
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Taipei">
        <TripCard trip={data} onCopyCode={vi.fn()} onQuickExpense={vi.fn()} />
      </NextIntlClientProvider>
    );
    const { container, rerender } = render(renderCard(trip));
    const main = screen.getByRole('link', { name: new RegExp(messages.trips.card.openTrip) });
    const card = main.closest('[data-trip-card]') as HTMLElement;
    expect(main).toHaveAccessibleName(new RegExp(trip.name));
    expect(within(card).getByRole('heading', { name: trip.name })).toBeVisible();
    expect(within(card).getByText(messages.trips.card.phase.past)).toBeVisible();
    expect(within(card).getByText(messages.trips.card.myShare)).toBeVisible();
    expect(within(card).getByText(messages.trips.card.pay)).toBeVisible();
    const dates = messages.trips.card.partialDates
      .replace('{start}', messages.trips.card.notSet)
      .replace('{end}', locale === 'en' ? '1/3/2020' : '2020/1/3');
    expect(within(card).getByText(dates)).toBeVisible();
    expect(within(card).getByText(messages.trips.card.destinationUnset)).toBeVisible();
    expect(main.getAttribute('aria-label')).toContain(messages.trips.card.destinationUnset);
    expect(within(card).getAllByText(/JPY/)).toHaveLength(2);
    expect(screen.getByRole('button').getAttribute('aria-label')).toContain(trip.name);
    expect(screen.getByRole('link', { name: messages.trips.card.viewSettlement })).toHaveAttribute(
      'href',
      '/trips/abcdef/settlement'
    );
    expect(within(main).queryByRole('button')).toBeNull();
    expect(screen.queryByText('private description')).toBeNull();
    await act(() => expectNoSeriousAxeViolations(container));

    const names = { zh: '臺南市', 'zh-CN': '台南市', en: 'Tainan', jp: '台南市' };
    rerender(renderCard({ ...trip, itinerary_area: { day_number: 2, name: names.zh, names } }));
    const area = messages.trips.card.itineraryArea.replace('{place}', names[locale]);
    expect(area).not.toContain('{day}');
    expect(within(card).getByText(area)).toBeVisible();
    expect(main.getAttribute('aria-label')).toContain(area);
    expect(within(card).queryByText(messages.trips.card.destinationUnset)).toBeNull();
    expect(within(card).getByText(dates)).toBeVisible();
    rerender(
      renderCard({
        ...trip,
        start_date: '2099-01-01',
        end_date: '2099-01-03',
        itinerary_area: { day_number: 2, name: names.zh, names },
      })
    );
    expect(within(card).getByText(area)).toBeVisible();
    expect(main.getAttribute('aria-label')).toContain(area);
    expect(within(card).getByText(messages.trips.card.phase.upcoming)).toBeVisible();
  }
);
