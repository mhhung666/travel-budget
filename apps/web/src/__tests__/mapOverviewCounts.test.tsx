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
const visited = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries', () => ({
  useVisitedPlaces: visited,
  useMapPhotos: () => ({}),
  useCollections: () => ({}),
  useAirports: () => ({}),
}));
afterEach(cleanup);

const tripDefaults = {
  created_at: '2024-01-01',
  description: null,
  budget: null,
  legacy_budget: null,
  currency_settings: null,
  member_count: 1,
  my_spent: 0,
  my_balance: 0,
};

it('distinguishes same-name pins from one trip in the list, detail and itinerary day layer', async () => {
  const user = userEvent.setup();
  const pin = {
    name: 'Bangkok',
    names: { zh: '曼谷' },
    countryCode: 'TH',
    planned: false,
    lat: 13.71,
    lon: 100.5,
    tripIds: ['trip1'],
  };
  visited.mockReturnValue({
    data: [
      { ...pin, weight: 1, dayNumbers: [5] },
      { ...pin, lat: 13.78, weight: 3, dayNumbers: [3, 1, 2] },
    ],
  });
  const trip: TripWithMembers = {
    ...tripDefaults,
    id: 'trip1',
    name: '泰國旅行',
    hash_code: 'sample11',
    start_date: '2025-01-01',
    end_date: '2025-01-05',
    archived_at: '2025-02-01',
    destination_location: { ...pin, lat: 13.711, country_code: 'TH', display_name: 'Bangkok' },
  };
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={[trip]} loading={false} error="" />
    </NextIntlClientProvider>
  );
  for (const hint of ['主要目的地 · 第 5 天', '第 1–3 天']) {
    expect(screen.getByRole('heading', { name: '已出發 1 趟 · 2 個地點' })).toBeVisible();
    expect(screen.getByText(/同一城市可有多個地點/)).toBeVisible();
    const row = screen.getByRole('button', { name: new RegExp('曼谷\\s*泰國\\s*' + hint) });
    expect(within(row).getByText('2025 · 泰國旅行')).toBeVisible();
    await user.click(row);
    expect(screen.getByText(hint)).toBeVisible();
    expect(screen.queryByText(/不限旅行日期/)).toBeNull();
    expect(screen.queryByText(/同一城市可有多個地點/)).toBeNull();
    expect(screen.getByRole('link', { name: /泰國旅行/ })).toHaveAttribute(
      'href',
      '/trips/sample11'
    );
    expect(screen.queryByText(/重遊/)).toBeNull();
    await user.click(screen.getByRole('button', { name: '所有地點' }));
  }
  await user.click(screen.getByRole('button', { name: '地圖圖層' }));
  await user.click(screen.getByRole('menuitem', { name: '行程日分布' }));
  await user.click(screen.getByRole('button', { name: /曼谷.*第 1–3 天.*2025 · 泰國旅行/ }));
  expect(screen.getByText('第 1–3 天')).toBeVisible();
});

it('keeps gaps between days and never combines planned places with past visits', () => {
  const pin = {
    name: '曼谷',
    countryCode: 'TH',
    planned: false,
    lat: 13.7,
    lon: 100.5,
    tripIds: ['a'],
  };
  visited.mockReturnValue({
    data: [
      { ...pin, weight: 4, dayNumbers: [6, 2, 3, 1] },
      { ...pin, lat: 13.8, weight: 1, dayNumbers: [4] },
      { ...pin, planned: true, weight: 1, dayNumbers: [5], tripIds: ['b'] },
      { ...pin, countryCode: 'US', lat: 40, weight: 1, dayNumbers: [7] },
    ],
  });
  const trip = {
    ...tripDefaults,
    id: 'a',
    hash_code: 'sample01',
    name: 'A',
    start_date: '2025-01-01',
    end_date: '2025-01-07',
    archived_at: null,
    destination_location: null,
  };
  const plan = {
    ...trip,
    id: 'b',
    hash_code: 'sample02',
    name: 'B',
    start_date: null,
    end_date: null,
  };
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={[trip, plan]} loading={false} error="" />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('第 1–3、6 天')).toBeVisible();
  expect(screen.getByText('第 4 天')).toBeVisible();
  expect(screen.queryByText(/第 [57] 天/)).toBeNull();
});

it('distinguishes identical destinations on different trips even when trip names match', async () => {
  const user = userEvent.setup();
  visited.mockReturnValue({ data: [] });
  const trips = ['春遊', '春遊', '冬遊'].map((name, i) => ({
    ...tripDefaults,
    name,
    id: String(i),
    hash_code: 'sample0' + i,
    start_date: '2025-01-01',
    end_date: '2025-01-07',
    archived_at: null,
    destination_location: { lat: 13.8 - i / 10, lon: 100.5, name: '曼谷', display_name: '曼谷' },
  }));
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={trips} loading={false} error="" />
    </NextIntlClientProvider>
  );
  expect(screen.getByRole('button', { name: /主要目的地.*2025 · 冬遊/ })).toBeVisible();
  expect(screen.getByRole('button', { name: /主要目的地 · 地點 2.*2025 · 春遊/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /主要目的地 · 地點 1.*2025 · 春遊/ }));
  expect(screen.getByRole('link', { name: /春遊/ })).toHaveAttribute('href', '/trips/sample01');
});

it('uses travel years for cross-year, end-only and undated trips and keeps shared pins distinct', async () => {
  const user = userEvent.setup();
  const dates = [
    ['2024-12-31', '2025-01-03'],
    [null, '2023-01-02'],
    [null, null],
    ['2099-01-01', null],
  ];
  const trips = dates.map(([start_date, end_date], i) => ({
    ...tripDefaults,
    id: String(i),
    name: '跨年旅行',
    hash_code: 'sample0' + i,
    start_date,
    end_date,
    archived_at: null,
    destination_location: { lat: 13.5 + i / 10, lon: 100.5, name: '曼谷', display_name: '曼谷' },
  }));
  visited.mockReturnValue({
    data: [
      {
        lat: 13.9,
        lon: 100.5,
        name: '曼谷',
        weight: 2,
        tripIds: ['1', '0'],
        dayNumbers: [1, 2],
        planned: false,
      },
    ],
  });
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={trips} loading={false} error="" />
    </NextIntlClientProvider>
  );
  expect(screen.getByRole('button', { name: /主要目的地.*2024–2025 · 跨年旅行/ })).toBeVisible();
  expect(screen.getByRole('button', { name: /主要目的地.*2023 · 跨年旅行/ })).toBeVisible();
  const shared = screen.getByRole('button', { name: /曼谷.*2 趟旅行/ });
  expect(shared).toHaveTextContent('2024–2025 · 跨年旅行');
  expect(shared).toHaveTextContent('2023 · 跨年旅行');
  expect(shared).not.toHaveTextContent('第 1–2 天');
  expect(screen.queryByText(/地點 [12]/)).toBeNull();
  await user.click(screen.getByRole('button', { name: '計畫' }));
  expect(screen.getByText(/同一城市可有多個地點/)).toBeVisible();
  expect(screen.getByText('未排日期 · 跨年旅行')).toBeVisible();
  expect(screen.getByText('2099 · 跨年旅行')).toBeVisible();
  expect(screen.queryByText(/2024–2025/)).toBeNull();
});

it('counts missing locations within the current tab and both tabs within the selected years', async () => {
  const user = userEvent.setup();
  visited.mockReturnValue({
    data: Array.from({ length: 21 }, (_, index) => ({
      lat: 25,
      lon: 120 + index,
      name: `Place ${index}`,
      planned: false,
      weight: 2,
      tripIds: ['trip0', 'trip7'],
    })),
  });
  // Ten archived and two active. Trip 7 has only itinerary pins, trips 8–10
  // have no pins, and the undated trip belongs to Plans in All years.
  const trips: TripWithMembers[] = Array.from({ length: 12 }, (_, index) => ({
    ...tripDefaults,
    id: `trip${index}`,
    name: `Trip ${index}`,
    hash_code: `sample${index}`,
    archived_at: index < 10 ? '2025-02-01' : null,
    start_date: index < 11 ? '2024-12-31' : null,
    end_date: index < 11 ? '2025-01-02' : null,
    destination_location:
      index < 7 ? { name: 'Place 0', display_name: 'Place 0', lat: 25, lon: 120 } : null,
  }));
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={trips} loading={false} error="" />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('足跡與計畫共 12 趟（含已封存）')).toBeVisible();
  expect(screen.getByText('不限旅行日期，含未排日期的旅行。')).toBeVisible();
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
  expect(screen.queryByText(/同一城市可有多個地點/)).toBeNull();
  expect(screen.getByRole('link', { name: /Trip 11/ })).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: '選擇年份' }), '2025');
  expect(screen.getByText('足跡與計畫共 11 趟（含已封存）')).toBeVisible();
  expect(screen.getByText('旅行日期只要涵蓋 2025 年的任一天就計入。')).toBeVisible();
  expect(screen.queryByText(/不限旅行日期/)).toBeNull();
  expect(screen.getByRole('heading', { name: '已出發 11 趟 · 21 個地點' })).toBeVisible();
});
