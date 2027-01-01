import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import TripMapView from '@/components/map/TripMapView';
import zh from '@/i18n/messages/zh.json';
import en from '@/i18n/messages/en.json';
import type { TripWithMembers } from '@/types';

vi.unmock('next-intl');
vi.mock('next/dynamic', () => ({
  default: () => (props: { itineraryLegs?: unknown[]; mode: string }) => (
    <div data-testid="map-canvas" data-legs={props.itineraryLegs?.length} data-mode={props.mode} />
  ),
}));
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

import { resolveLocation } from '@/lib/places/resolve';
const bangkok = resolveLocation({
  name: 'Bangkok',
  display_name: 'Bangkok',
  lat: 13.71,
  lon: 100.5,
  country_code: 'TH',
})!;
const airport = resolveLocation({
  name: '素万那普国际机场',
  display_name: 'BKK',
  lat: 13.69,
  lon: 100.75,
  country_code: 'TH',
})!;
const trip: TripWithMembers = {
  ...tripDefaults,
  id: 'a',
  name: '泰國旅行',
  hash_code: 'sample11',
  start_date: '2025-01-01',
  end_date: '2025-01-05',
  archived_at: '2025-02-01',
  destination_location: bangkok,
};
function row(p: typeof bangkok, days: number[], id = 'a', source = 'day') {
  return {
    place: p.place,
    tripIds: [id],
    name: p.name,
    planned: false,
    weight: days.length,
    lat: p.lat,
    lon: p.lon,
    records: days.map((dayNumber) => ({ tripId: id, source, dayNumber, lat: p.lat, lon: p.lon })),
  };
}
function map(trips: TripWithMembers[]) {
  return (
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <TripMapView trips={trips} loading={false} error="" />
    </NextIntlClientProvider>
  );
}
it('shows Bangkok as one city, two stays, four days plus one distinct airport day in both views', async () => {
  const user = userEvent.setup();
  visited.mockReturnValue({
    data: [
      row(bangkok, [5]),
      row({ ...bangkok, lat: 13.78 }, [3, 1, 2]),
      row(airport, [4]),
      row(bangkok, [5], 'a', 'activity'),
    ],
  });
  render(map([trip]));
  for (const heat of [false, true]) {
    if (heat) {
      await user.click(screen.getByRole('button', { name: '地圖圖層' }));
      await user.click(screen.getByRole('menuitem', { name: /城市熱點圖.*行程日分布/ }));
      expect(screen.getByText(/熱力只計已出發/)).toBeVisible();
    }
    expect(screen.getByRole('heading', { name: '已出發 1 趟 · 1 城市 · 3 停留段' })).toBeVisible();
    expect(screen.getByText('5 筆行程日')).toBeVisible();
    expect(screen.getAllByText('曼谷')).toHaveLength(1);
    expect(screen.queryByText('素萬那普國際機場')).toBeNull();
    const city = screen.getByRole('button', { name: /曼谷.*1 趟 · 4 天.*2 段停留/ });
    city.focus();
    await user.keyboard('{Enter}');
    expect(city).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('第 1–3 天')).toBeVisible();
    expect(screen.getByText('主要目的地 · 第 5 天')).toBeVisible();
    expect(screen.getByRole('link', { name: /泰國旅行/ })).toHaveAttribute(
      'href',
      '/trips/sample11'
    );
    expect(screen.queryByText(/重遊/)).toBeNull();
    await user.click(screen.getByText('逐日地區'));
    expect(await screen.findByText('素萬那普國際機場')).toBeVisible();
    expect(screen.getByText('機場')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '所有地點' }));
  }
});
it('formats an English stay range, individual days and singular totals without ICU errors', async () => {
  const user = userEvent.setup();
  visited.mockReturnValue({ data: [row(bangkok, [1, 2, 3]), row(airport, [4])] });
  const onError = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Taipei" onError={onError}>
      <TripMapView trips={[trip]} loading={false} error="" />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('1 trip · 1 city · 2 stays')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Bangkok.*1 trip · 3 days/ }));
  expect(screen.getByText(/Days 1–3/)).toBeVisible();
  await user.click(screen.getByText(en.map.timeline));
  expect(await screen.findByText('Day 4')).toBeVisible();
  expect(onError).not.toHaveBeenCalled();
});

it('retains distinct visits, identical trip names, undated plans and cross-year labels', async () => {
  const user = userEvent.setup();
  const trips = [
    trip,
    { ...trip, id: 'b', hash_code: 'sample12', start_date: '2024-12-28', end_date: '2025-01-02' },
    { ...trip, id: 'c', hash_code: 'sample13', start_date: null, end_date: '2023-11-08' },
    { ...trip, id: 'd', hash_code: 'sample14', start_date: null, end_date: null },
    { ...trip, id: 'e', hash_code: 'sample15', start_date: '2099-01-01', end_date: null },
  ];
  visited.mockReturnValue({
    data: [row(bangkok, [1, 2]), row(bangkok, [3], 'b'), row(bangkok, [4], 'd')],
  });
  render(map(trips));
  expect(screen.getByText('已出發 3 趟 · 1 城市 · 2 停留段')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /曼谷/ }));
  expect(screen.getByText('重遊 · 共 3 趟旅行')).toBeVisible();
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    '/trips/sample11',
    '/trips/sample12',
    '/trips/sample13',
  ]);
  expect(screen.getByText('主要目的地 · 第 1–2 天')).toBeVisible();
  expect(screen.getByText('主要目的地 · 第 3 天')).toBeVisible();
  expect(screen.queryByText(/第 1–3 天/)).toBeNull();
  await user.click(screen.getByRole('button', { name: '計畫' }));
  expect(screen.getByText('計畫中 2 趟 · 1 城市 · 1 停留段')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  const options = within(screen.getByRole('combobox', { name: '篩選旅行' }));
  for (const period of ['2024–2025', '2023', '未排日期', '2099'])
    expect(options.getByText(period + ' · 泰國旅行')).toBeVisible();
  await user.selectOptions(screen.getByLabelText('篩選旅行'), 'b');
  expect(screen.getByText('已出發 1 趟 · 1 城市 · 1 停留段')).toBeVisible();
});
it('preserves trip totals including archived and unlocated trips within the selected years', async () => {
  const user = userEvent.setup();
  visited.mockReturnValue({ data: [row(bangkok, [1, 2], 'trip7')] });
  const trips = Array.from({ length: 12 }, (_, index) => ({
    ...trip,
    id: 'trip' + index,
    name: 'Trip ' + index,
    hash_code: 'sample' + index,
    archived_at: index < 10 ? '2025-02-01' : null,
    start_date: index < 11 ? '2024-12-31' : null,
    end_date: index < 11 ? '2025-01-02' : null,
    destination_location: index < 7 ? bangkok : null,
  }));
  render(map(trips));
  await user.click(screen.getByText('如何計算'));
  expect(screen.getByText('足跡與計畫共 12 趟（含已封存）')).toBeVisible();
  expect(screen.getByText('不限旅行日期，含未排日期的旅行。')).toBeVisible();
  expect(screen.getByRole('heading', { name: '已出發 11 趟 · 1 城市 · 1 停留段' })).toBeVisible();
  const summary = screen.getByText('其中 3 趟還沒有地點');
  await user.click(summary);
  expect(
    within(summary.closest('details')!)
      .getAllByRole('link')
      .map((e) => e.getAttribute('href'))
  ).toEqual(['/trips/sample8', '/trips/sample9', '/trips/sample10']);
  await user.click(screen.getByRole('button', { name: '計畫' }));
  expect(screen.getByRole('heading', { name: '計畫中 1 趟 · 0 城市 · 0 停留段' })).toBeVisible();
  expect(screen.getByRole('link', { name: /Trip 11/ })).toBeVisible();
  await user.selectOptions(screen.getByLabelText('選擇年份'), '2025');
  expect(screen.getByText('足跡與計畫共 11 趟（含已封存）')).toBeVisible();
  expect(screen.getByText('旅行日期只要涵蓋 2025 年的任一天就計入。')).toBeVisible();
  expect(screen.getByRole('heading', { name: '已出發 11 趟 · 1 城市 · 1 停留段' })).toBeVisible();
});
it('groups SARs separately and filters typed children, unresolved names and original trip links', async () => {
  const user = userEvent.setup();
  const wanChai = resolveLocation({
    name: '灣仔',
    display_name: '灣仔',
    country_code: 'CN',
    lat: 22.28,
    lon: 114.17,
  })!;
  const taipa = resolveLocation({
    name: '氹仔',
    display_name: '氹仔',
    country_code: 'CN',
    lat: 22.16,
    lon: 113.55,
  })!;
  visited.mockReturnValue({ data: [row(wanChai, [1]), row(taipa, [2]), row(airport, [3])] });
  render(map([{ ...trip, destination_location: resolveLocation({ ...bangkok, name: '未核對' }) }]));
  expect(screen.getByText('香港')).toBeVisible();
  expect(screen.getByText('澳門')).toBeVisible();
  expect(screen.queryByText('中國大陸')).toBeNull();
  expect(screen.queryByText('灣仔')).toBeNull();
  await user.click(screen.getByRole('button', { name: /香港/ }));
  expect(screen.getByText('灣仔')).toBeVisible();
  await user.click(screen.getByText('1 筆地點待確認'));
  expect(screen.getByText('未核對')).toBeVisible();
  await user.type(screen.getByRole('searchbox'), '灣仔');
  expect(screen.getByText('1 筆行程日')).toBeVisible();
  expect(screen.queryByText('澳門')).toBeNull();
  await user.clear(screen.getByRole('searchbox'));
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  await user.selectOptions(screen.getByLabelText('地點類型'), 'airports');
  expect(screen.getByRole('button', { name: /素萬那普國際機場.*機場/ })).toBeVisible();
  expect(screen.getByText('1 筆行程日')).toBeVisible();
});

it('previews all three Hong Kong districts under a single flag and finds each original stop', async () => {
  const user = userEvent.setup();
  const districts = [
    ['沙田', 'Sha Tin', 22.39, 114.19],
    ['灣仔', 'Wan Chai', 22.28, 114.17],
    ['元朗', 'Yuen Long', 22.44, 114.02],
  ] as const;
  visited.mockReturnValue({
    data: districts.map(([, en, lat, lon], i) =>
      row(
        resolveLocation({
          name: '香港',
          display_name: en + ', Hong Kong, China',
          country_code: 'CN',
          lat,
          lon,
        })!,
        [i + 1]
      )
    ),
  });
  render(map([{ ...trip, destination_location: null }]));
  const hk = screen.getByRole('button', { name: /香港.*包含 沙田 · 灣仔 · 元朗/ });
  expect(hk).toHaveTextContent('🇭🇰');
  expect(hk).not.toHaveTextContent('🇨🇳');
  expect(hk).toHaveTextContent('1 趟 · 3 天');
  await user.click(hk);
  for (const [name] of districts) expect(screen.getByText(name)).toBeVisible();
  const search = screen.getByRole('searchbox');
  for (const [name, en] of districts) {
    await user.clear(search);
    await user.type(search, en);
    expect(screen.getByText('包含 ' + name)).toBeVisible();
    expect(screen.getByText('1 筆行程日')).toBeVisible();
  }
});

it('lists the actual first-level boundary coverage even with no trips', async () => {
  const user = userEvent.setup();
  visited.mockReturnValue({ data: [] });
  render(map([]));
  await user.click(screen.getByRole('button', { name: '地圖圖層' }));
  expect(screen.getByText('省級邊界與地名支援範圍')).toBeVisible();
  expect(screen.getByRole('note')).toHaveTextContent(
    '中國 · 日本 · 泰國 · 台灣 · 南韓 · 馬來西亞 · 德國 · 埃及'
  );
});

it('keeps both heat and route controls available across layers and draws only adjacent filtered days', async () => {
  const user = userEvent.setup();
  const later = {
    ...trip,
    id: 'b',
    name: '單日',
    start_date: '2099-01-01',
    end_date: '2099-01-01',
  };
  visited.mockReturnValue({
    data: [row(bangkok, [1, 2, 3, 5]), row(airport, [4]), row(bangkok, [1], 'b')],
  });
  render(map([trip, later]));
  const canvas = screen.getByTestId('map-canvas');
  const menu = async (name: RegExp) => {
    await user.click(screen.getByRole('button', { name: '地圖圖層' }));
    for (const item of [/國家/, /飛行/, /相片/, /城市熱點圖.*行程日分布/, /每日路線/])
      expect(screen.getByRole('menuitem', { name: item })).toBeEnabled();
    await user.click(screen.getByRole('menuitem', { name }));
  };
  await menu(/國家/);
  await menu(/每日路線/);
  const tripSelect = screen.getByRole('combobox', { name: '篩選旅行' });
  expect(tripSelect).toHaveDisplayValue('選一趟旅行查看路線');
  await waitFor(() => expect(tripSelect).toHaveFocus());
  expect(screen.getByRole('checkbox', { name: '顯示逐日路線' })).toBeChecked();
  expect(canvas).toHaveAttribute('data-legs', '0');
  await user.selectOptions(tripSelect, 'a');
  expect(canvas).toHaveAttribute('data-legs', '2');
  await user.click(screen.getByText('查看 2 段移動'));
  expect(screen.getByText(/第 3 天 曼谷 → 第 4 天 素萬那普國際機場/)).toBeVisible();
  expect(screen.getByText(/第 4 天 素萬那普國際機場 → 第 5 天 曼谷/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  await user.selectOptions(screen.getByLabelText('地點類型'), 'cities');
  expect(canvas).toHaveAttribute('data-legs', '0');
  expect(screen.getByText(/相鄰兩天有不同地區/)).toBeVisible();
  await user.selectOptions(tripSelect, 'b');
  expect(canvas).toHaveAttribute('data-mode', 'planned');
  expect(screen.getByRole('checkbox', { name: '顯示逐日路線' })).toBeChecked();
  await menu(/城市熱點圖/);
  expect(canvas).toHaveAttribute('data-mode', 'heat');
  expect(canvas).not.toHaveAttribute('data-legs');
  await menu(/每日路線/);
  expect(screen.getByRole('combobox', { name: '篩選旅行' })).toHaveValue('');
  await menu(/每日路線/);
  expect(canvas).not.toHaveAttribute('data-legs');
});
