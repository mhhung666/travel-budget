import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import TripMapView from '@/components/map/TripMapView';
import zh from '@/i18n/messages/zh.json';
import en from '@/i18n/messages/en.json';
import type { TripWithMembers } from '@/types';

vi.unmock('next-intl');
vi.mock('next/dynamic', () => ({
  default: () => (props: { dailyRoute?: { legs: unknown[] }; mode: string }) => (
    <div
      data-testid="map-canvas"
      data-legs={props.dailyRoute?.legs.length}
      data-mode={props.mode}
    />
  ),
}));
vi.mock('@/components/map/MapShareDialog', () => ({ default: () => null }));
vi.mock('@/components/collections/DeferredDialogs', () => ({ FlightRecordDialog: () => null }));
const routeRead = vi.hoisted(() => vi.fn(() => ({})));
const visited = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries', () => ({
  useTripRoute: routeRead,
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
    expect(screen.queryByText(/^重遊 ·/)).toBeNull();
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
  expect(
    options.getByRole('group', { name: '已出發 3 趟' }).querySelectorAll('option')
  ).toHaveLength(3);
  expect(
    options.getByRole('group', { name: '計畫中 2 趟' }).querySelectorAll('option')
  ).toHaveLength(2);
  for (const period of ['2024–2025', '2023', '未排日期', '2099'])
    expect(options.getByText(period + ' · 泰國旅行')).toBeVisible();
  await user.selectOptions(screen.getByLabelText('篩選旅行'), 'b');
  expect(screen.getByText('已出發 1 趟 · 1 城市 · 1 停留段')).toBeVisible();
  await user.click(screen.getByText('如何計算'));
  expect(screen.getByText('符合篩選共 1 趟（含已封存）')).toBeVisible();
  expect(screen.getByText('已出發 1 趟 · 計畫中 0 趟')).toBeVisible();
  expect(screen.queryByText(/足跡與計畫共 5 趟/)).toBeNull();
});
it('keeps a selected route and its counts on the same tab across midnight and a date edit', async () => {
  const user = userEvent.setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2027, 0, 1, 23, 59));
    const future = {
      ...trip,
      id: 'tomorrow',
      name: '跨日',
      start_date: '2027-01-02',
      end_date: '2027-01-04',
    };
    visited.mockReturnValue({ data: [row(bangkok, [1], future.id)] });
    const { rerender } = render(map([trip, future]));
    await user.click(screen.getByRole('button', { name: '地圖圖層' }));
    await user.click(screen.getByRole('menuitem', { name: /每日路線/ }));
    await user.selectOptions(screen.getByLabelText('篩選旅行'), future.id);
    expect(screen.getByText('計畫中 1 趟 · 1 城市 · 1 停留段')).toBeVisible();
    expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-mode', 'planned');
    vi.setSystemTime(new Date(2027, 0, 2, 0, 1));
    fireEvent.focus(window);
    expect(visited).toHaveBeenLastCalledWith(true, null, '2027-01-02');
    expect(screen.getByText('已出發 1 趟 · 1 城市 · 1 停留段')).toBeVisible();
    expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-mode', 'footprints');
    expect(routeRead).toHaveBeenLastCalledWith(future.id);
    rerender(map([trip, { ...future, start_date: '2027-01-03' }]));
    expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-mode', 'planned');
    expect(screen.getByLabelText('篩選旅行')).toHaveValue(future.id);
    expect(screen.getByText('計畫中 1 趟 · 1 城市 · 1 停留段')).toBeVisible();
    rerender(map([trip]));
    expect(routeRead).toHaveBeenLastCalledWith('');
    expect(screen.getByLabelText('篩選旅行')).toHaveValue('');
  } finally {
    vi.useRealTimers();
  }
});

it('opens a future return to the same country without adding it to the visited or planned-only totals', async () => {
  const user = userEvent.setup();
  const upcoming = {
    ...trip,
    id: 'plan',
    name: '下次泰國',
    start_date: '2099-01-02',
    end_date: '2099-01-04',
  };
  visited.mockReturnValue({ data: [row(bangkok, [1, 2]), row(bangkok, [1, 2, 3], upcoming.id)] });
  render(map([trip, upcoming]));
  await user.click(screen.getByRole('button', { name: '地圖圖層' }));
  await user.click(screen.getByRole('menuitem', { name: /國家/ }));
  expect(screen.getByRole('heading', { name: '已造訪 1 個國家' })).toBeVisible();
  expect(screen.getByRole('button', { name: /泰國.*2 筆行程日/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /泰國.*計畫中 1 趟/ }));
  expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-mode', 'planned');
  expect(screen.getByText('計畫中 1 趟 · 1 城市 · 1 停留段')).toBeVisible();
  expect(screen.getByRole('link', { name: /下次泰國/ })).toBeVisible();
  expect(screen.queryByRole('link', { name: /泰國旅行/ })).toBeNull();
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
  expect(screen.getByText('已出發 11 趟 · 計畫中 1 趟')).toBeVisible();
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
  expect(screen.getByText('已出發 11 趟 · 計畫中 0 趟')).toBeVisible();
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

it('keeps both heat and route controls available across layers and never draws movements for stays alone', async () => {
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
  routeRead.mockImplementation(() => ({
    data: {
      hasTransport: false,
      legs: [],
      issues: [],
      stays: [
        { day: 3, point: bangkok.place },
        { day: 4, point: airport.place },
        { day: 5, point: bangkok.place },
      ],
    },
  }));
  render(map([trip, later]));
  const canvas = screen.getByTestId('map-canvas');
  const menu = async (name: RegExp) => {
    await user.click(screen.getByRole('button', { name: '地圖圖層' }));
    for (const item of [/國家/, /飛行/, /相片/, /城市熱點圖.*行程日分布/, /每日路線|停留順序/])
      expect(screen.getByRole('menuitem', { name: item })).toBeEnabled();
    await user.click(screen.getByRole('menuitem', { name }));
  };
  await menu(/國家/);
  await menu(/每日路線/);
  const tripSelect = screen.getByRole('combobox', { name: '篩選旅行' });
  expect(tripSelect).toHaveDisplayValue('選一趟旅行查看路線');
  await waitFor(() => expect(tripSelect).toHaveFocus());
  expect(screen.getByRole('checkbox', { name: '顯示逐日路線' })).toBeChecked();
  expect(canvas).not.toHaveAttribute('data-legs');
  await user.selectOptions(tripSelect, 'a');
  expect(canvas).toHaveAttribute('data-legs', '0');
  expect(screen.getByText('停留順序', { selector: 'summary' })).toBeVisible();
  expect(screen.getByText(/第 3 天 · 曼谷/)).toBeVisible();
  expect(screen.getByText(/第 4 天 · 素萬那普國際機場/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  await user.selectOptions(screen.getByLabelText('地點類型'), 'cities');
  expect(canvas).toHaveAttribute('data-legs', '0');
  expect(screen.getByText(/僅顯示符合篩選的路段/)).toBeVisible();
  await user.selectOptions(tripSelect, 'b');
  expect(canvas).toHaveAttribute('data-mode', 'planned');
  expect(screen.queryByLabelText('地點類型')).toBeNull();
  expect(screen.getByRole('checkbox', { name: '顯示停留順序' })).toBeChecked();
  await menu(/城市熱點圖/);
  expect(canvas).toHaveAttribute('data-mode', 'heat');
  expect(canvas).not.toHaveAttribute('data-legs');
  await menu(/每日路線/);
  expect(screen.getByRole('combobox', { name: '篩選旅行' })).toHaveValue('');
  await menu(/每日路線/);
  expect(canvas).not.toHaveAttribute('data-legs');
});

it('lists genuine visits first and shows each Hong Kong connection without inflating revisits', async () => {
  const hk = resolveLocation({
    name: '香港',
    lat: 22.28,
    lon: 114.17,
    country_code: 'HK',
    display_name: '香港',
  })!;
  const data = (id: string, days: number[]) => {
    const pick = row(hk, days, id, 'activity');
    return { ...pick, records: pick.records.map((r) => ({ ...r, passage: 'transfer' })) };
  };
  const trips = ['香港一月', '香港三月', '曼谷七月', '成都九月'].map((name, index) => ({
    ...trip,
    id: String(index),
    name,
    hash_code: 'mapvisit' + index,
    destination_location: null,
    start_date: '2025-0' + (1 + 2 * index) + '-01',
    end_date: null,
  }));
  visited.mockReturnValue({
    data: [row(hk, [1, 2], '0'), row(hk, [1, 2, 3], '1'), data('2', [5]), data('3', [1, 5, 5])],
  });
  const user = userEvent.setup();
  render(map(trips));
  const pin = screen.getByRole('button', { name: /香港.*2 趟 · 5 天 · 轉機 2 趟/ });
  await user.click(pin);
  expect(screen.getByText('重遊 · 共 2 趟旅行')).toBeVisible();
  expect(screen.getByText('轉機 2 趟')).toBeVisible();
  expect(screen.getAllByRole('link').map((el) => el.getAttribute('href'))).toEqual([
    '/trips/mapvisit1',
    '/trips/mapvisit0',
    '/trips/mapvisit3',
    '/trips/mapvisit2',
  ]);
  expect(screen.getAllByText('轉機 · 第 5 天')).toHaveLength(2);
  expect(screen.getByText('轉機 · 第 1 天')).toBeVisible();
  expect(screen.queryByText('活動地點')).toBeNull();
  await user.type(screen.getByRole('searchbox'), '成都九月');
  expect(screen.getByText('篩選中')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /香港.*轉機 1 趟/ }));
  expect(screen.getAllByText('香港')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /成都九月/ })).toBeVisible();
  expect(screen.queryByText(/^重遊 ·/)).toBeNull();
  expect(screen.getByText('已出發 1 趟 · 1 個地點')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(screen.queryByText('篩選中')).toBeNull();
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

it('closes the panel on tab and year changes, keeps tab filters and returns focus after reset', async () => {
  const user = userEvent.setup();
  const plan = { ...trip, id: 'plan', start_date: null, end_date: null };
  visited.mockReturnValue({ data: [row(bangkok, [1]), row(bangkok, [1], 'plan')] });
  render(map([trip, plan]));
  const toggle = screen.getByRole('button', { name: /排序方式/ });
  const input = screen.getByRole('searchbox');
  await user.type(input, '曼谷');
  await user.click(toggle);
  await user.selectOptions(screen.getByLabelText('地點類型'), 'cities');
  await user.selectOptions(screen.getByLabelText('排序方式'), 'name');
  for (const name of ['計畫', '足跡']) {
    await user.click(screen.getByRole('button', { name }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('地點類型')).toBeNull();
    expect(input).toHaveValue('曼谷');
    await user.click(toggle);
    expect(screen.getByLabelText('地點類型')).toHaveValue('cities');
    expect(screen.getByLabelText('排序方式')).toHaveValue('name');
  }
  await user.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(toggle).toHaveFocus();
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(input).toHaveValue('');
  await user.click(toggle);
  expect(screen.getByLabelText('地點類型')).toHaveValue('all');
  expect(screen.getByLabelText('排序方式')).toHaveValue('recent');
  await user.selectOptions(screen.getByLabelText('選擇年份'), '2025');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByLabelText('地點類型')).toBeNull();
});

it('labels airport results with airport and trip totals, even with collapsed filters', async () => {
  const trips = ['a', 'b'].map((id) => ({
    ...trip,
    id,
    hash_code: 'sample1' + id,
    destination_location: null,
  }));
  visited.mockReturnValue({
    data: [row(airport, [1, 3], 'a', 'activity'), row(airport, [2], 'b', 'activity')],
  });
  const user = userEvent.setup();
  render(map(trips));
  const toggle = screen.getByRole('button', { name: /排序方式/ });
  await user.click(toggle);
  await user.selectOptions(screen.getByLabelText('排序方式'), 'days');
  expect(screen.queryByText('篩選中')).toBeNull();
  await user.selectOptions(screen.getByLabelText('地點類型'), 'airports');
  await user.click(toggle);
  expect(screen.getByText('篩選中')).toBeVisible();
  expect(screen.getByRole('heading', { name: '已出發 2 趟 · 1 座機場' })).toBeVisible();
  expect(screen.getByText('涵蓋 1 個國家與地區')).toBeVisible();
  expect(screen.queryByText(/0 城市|0 筆行程日/)).toBeNull();
  await user.click(screen.getByRole('button', { name: /素萬那普國際機場.*僅機場或航班 2 趟/ }));
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getByText('機場或航班 · 第 3 天')).toBeVisible();
  expect(screen.getByRole('button', { name: /篩選中 · 機場.*收合清單/ })).toBeVisible();
  expect(screen.queryByText(/^重遊 ·/)).toBeNull();
  await user.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(screen.queryByText('篩選中')).toBeNull();
});

it('explains the Taiwan airport subtotal without adding a pin for a flight home', async () => {
  const user = userEvent.setup();
  const airport = resolveLocation({
    name: '桃園國際機場',
    display_name: '桃園國際機場',
    lat: 25.078,
    lon: 121.233,
    country_code: 'TW',
  })!;
  const city = resolveLocation({
    name: '臺中市',
    display_name: '臺中市',
    lat: 24.15,
    lon: 120.67,
    country_code: 'TW',
  })!;
  const trips = ['a', 'b', 'c', 'd', 'e', 'home', 'visit'].map((id) => ({
    ...trip,
    id,
    name: id,
    destination_location: null,
  }));
  const home = row(city, [5], 'home');
  visited.mockReturnValue({
    data: [
      ...trips.slice(0, 5).map(({ id }) => row(airport, [1, 4], id, 'activity')),
      { ...home, records: home.records.map((r) => ({ ...r, passage: 'flight' })) },
      row(city, [2], 'visit'),
    ],
  });
  render(map(trips));
  expect(screen.getByRole('button', { name: /台灣.*1 趟.*僅機場或航班 6 趟/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  await user.selectOptions(screen.getByLabelText('地點類型'), 'airports');
  expect(screen.getByRole('heading', { name: '已出發 5 趟 · 1 座機場' })).toBeVisible();
  expect(
    screen.getByText(
      '台灣的「僅機場或航班」共 6 趟。其中 5 趟有相符的機場地點，另 1 趟只有航班紀錄。'
    )
  ).toBeVisible();
  expect(document.querySelectorAll('button[data-place]')).toHaveLength(1);
  await user.click(screen.getByText('如何計算'));
  expect(screen.getByText(/只標了城市的航班/)).toBeVisible();
  await user.type(screen.getByRole('searchbox'), '桃園');
  expect(screen.queryByText(/另 1 趟只有航班紀錄/)).toBeNull();
  await user.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(screen.queryByText(/只標了城市的航班/)).toBeNull();
});

it('counts distinct activity locations behind a single regional pin only for matching searches', async () => {
  const user = userEvent.setup();
  const trips = ['a', 'b', 'c'].map((id) => ({
    ...trip,
    id,
    name: '港島 ' + id,
    hash_code: 'sample1' + id,
    destination_location: null,
    start_date: id === 'c' ? null : trip.start_date,
    end_date: id === 'c' ? null : trip.end_date,
  }));
  const restaurants = Array.from({ length: 5 }, (_, i) =>
    resolveLocation({
      name: '茶餐廳 ' + i,
      lat: 22.278,
      lon: 114.175 + i / 1000,
      country_code: 'HK',
      display_name: '茶餐廳 ' + i + ', 灣仔區, 香港',
      picker: { osm: `node:${i + 1000}`, kind: 'restaurant' },
    })!
  );
  const meal = (i: number, id: string, days = [1]) => {
    const pick = row(restaurants[i], days, id, 'activity');
    return { ...pick, records: pick.records.map((r) => ({ ...r, areaId: 'hk:wan-chai' })) };
  };
  const hk = resolveLocation({
    name: '香港',
    lat: 22.28,
    lon: 114.17,
    country_code: 'HK',
    display_name: '香港',
  })!;
  visited.mockReturnValue({
    data: [
      row(hk, [1, 2]),
      meal(0, 'a', [1, 2]),
      meal(0, 'b'),
      meal(1, 'a'),
      meal(2, 'b'),
      meal(3, 'b'),
      meal(4, 'b'),
      meal(1, 'c'),
    ],
  });
  render(map(trips));
  const input = screen.getByRole('searchbox');
  await user.type(input, '灣仔');
  expect(screen.getByRole('heading', { name: '已出發 2 趟 · 5 個地點' })).toBeVisible();
  expect(screen.getAllByRole('button', { name: /香港.*包含/ })).toHaveLength(1);
  expect(screen.queryByText(/0 城市|0 停留段|0 筆行程日/)).toBeNull();
  await user.click(screen.getByRole('button', { name: '計畫' }));
  expect(screen.getByRole('heading', { name: '計畫中 1 趟 · 1 個地點' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: '足跡' }));
  await user.clear(input);
  await user.type(input, '茶餐廳 0');
  expect(screen.getByRole('heading', { name: '已出發 2 趟 · 1 個地點' })).toBeVisible();
  await user.clear(input);
  await user.type(input, '香港');
  expect(screen.getByRole('heading', { name: '已出發 2 趟 · 1 城市 · 1 停留段' })).toBeVisible();
  expect(screen.getByText('2 筆行程日')).toBeVisible();
});

it('shows why a district matched a venue and explains a directory entry with no footprint', async () => {
  const user = userEvent.setup();
  const restaurant = resolveLocation({
    name: '明寳石餐廳',
    lat: 22.278,
    lon: 114.175,
    country_code: 'HK',
    display_name: '明寳石餐廳, 灣仔區, 香港',
    picker: { osm: 'way:801', kind: 'restaurant' },
  })!;
  visited.mockReturnValue({ data: [] });
  render(map([{ ...trip, destination_location: restaurant }]));
  const input = screen.getByRole('searchbox');
  await user.type(input, 'Wan Chai District');
  const row = screen.getByRole('button', { name: /香港.*包含 灣仔 · 明寶石餐廳/ });
  await user.click(row);
  expect(screen.getByText('灣仔')).toBeVisible();
  expect(screen.getByText('明寶石餐廳')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  await user.selectOptions(screen.getByLabelText('地點類型'), 'sights');
  expect(screen.getByRole('button', { name: /明寶石餐廳.*灣仔/ })).toBeVisible();
  await user.selectOptions(screen.getByLabelText('地點類型'), 'towns');
  expect(screen.getByText('地區目錄有「灣仔」，目前範圍內沒有符合的旅行地點。')).toBeVisible();
  expect(document.querySelector('[data-place]')).toBeNull();
  await user.selectOptions(screen.getByLabelText('地點類型'), 'all');
  await user.clear(input);
  await user.type(input, '香港元朗区');
  expect(screen.getByText('地區目錄有「元朗」，目前範圍內沒有符合的旅行地點。')).toBeVisible();
  expect(document.querySelector('[data-place]')).toBeNull();
});
