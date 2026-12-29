import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import TripMapView from '@/components/map/TripMapView';
import zh from '@/i18n/messages/zh.json';
import type { TripWithMembers } from '@/types';

vi.unmock('next-intl');
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/map/MapShareDialog', () => ({ default: () => null }));
vi.mock('@/components/collections/DeferredDialogs', () => ({ FlightRecordDialog: () => null }));
vi.mock('@/hooks/queries', () => ({
  useVisitedPlaces: () => ({
    data: Array.from({ length: 21 }, (_, index) => ({
      lat: 25,
      lon: 120 + index,
      name: `Place ${index}`,
      planned: false,
      weight: 2,
      tripIds: ['trip0', 'trip7'],
    })),
  }),
  useMapPhotos: () => ({}),
  useCollections: () => ({}),
  useAirports: () => ({}),
}));
afterEach(cleanup);

it('counts missing locations within the current tab and both tabs within the selected years', async () => {
  const user = userEvent.setup();
  // Ten archived and two active. Trip 7 has only itinerary pins, trips 8–10
  // have no pins, and the undated trip belongs to Plans in All years.
  const trips: TripWithMembers[] = Array.from({ length: 12 }, (_, index) => ({
    id: `trip${index}`,
    name: `Trip ${index}`,
    hash_code: `sample${index}`,
    archived_at: index < 10 ? '2025-02-01' : null,
    start_date: index < 11 ? '2024-12-31' : null,
    end_date: index < 11 ? '2025-01-02' : null,
    destination_location:
      index < 7 ? { name: 'Place 0', display_name: 'Place 0', lat: 25, lon: 120 } : null,
    created_at: '2024-01-01',
    description: null,
    budget: null,
    legacy_budget: null,
    currency_settings: null,
    member_count: 1,
    my_spent: 0,
    my_balance: 0,
  }));
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={trips} loading={false} error="" />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('足跡與計畫共 12 趟（含已封存）')).toBeVisible();
  expect(screen.getByRole('heading', { name: '已出發 11 趟 · 21 個地點' })).toBeVisible();
  const summary = screen.getByText('其中 3 趟還沒有地點');
  await user.click(summary);
  const missing = within(summary.closest('details')!);
  expect(missing.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    '/trips/sample8',
    '/trips/sample9',
    '/trips/sample10',
  ]);

  await user.click(screen.getByRole('button', { name: '計畫' }));
  expect(screen.getByText('足跡與計畫共 12 趟（含已封存）')).toBeVisible();
  expect(screen.getByRole('heading', { name: '計畫中 1 趟 · 0 個地點' })).toBeVisible();
  expect(screen.getByRole('link', { name: /Trip 11/ })).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: '選擇年份' }), '2025');
  expect(screen.getByText('足跡與計畫共 11 趟（含已封存）')).toBeVisible();
  expect(screen.getByRole('heading', { name: '已出發 11 趟 · 21 個地點' })).toBeVisible();
});
