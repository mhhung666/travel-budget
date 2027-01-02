import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import zh from '@/i18n/messages/zh.json';
import TripMapView from '@/components/map/TripMapView';
import { locationForViewer } from '@/lib/places/project';
import { tripKeys } from '@/hooks/queries/keys';
import { footprints } from '@/lib/places/footprints';
import { defaultFilters } from '@/components/map/FootprintList';
import type { Location, TripWithMembers } from '@/types';
import type { VisitedPlace } from '@/lib/memberFootprints';
import type { MapPlace } from '@travel-budget/companion';

vi.unmock('next-intl');
const mock = vi.hoisted(() => ({ confirm: vi.fn(), read: vi.fn(), toast: vi.fn() }));
vi.mock('@/actions/mapPlace.actions', () => ({ confirmMapPlaces: mock.confirm }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mock.toast }) }));
vi.mock('@/hooks/queries', () => ({
  useTripRoute: () => ({}),
  useVisitedPlaces: mock.read,
  useMapPhotos: () => ({}),
  useCollections: () => ({}),
  useAirports: () => ({}),
}));
vi.mock('@/components/map/MapShareDialog', () => ({ default: () => null }));
vi.mock('@/components/collections/DeferredDialogs', () => ({ FlightRecordDialog: () => null }));
vi.mock('next/dynamic', () => ({
  default:
    () =>
    (props: {
      places: MapPlace[];
      selectedKeys: string[];
      onSelectPlaces: (keys: string[]) => void;
    }) => (
      <div data-testid="map">
        {props.places.map((p) => (
          <button
            key={p.key}
            aria-pressed={props.selectedKeys.includes(p.key)}
            onClick={() => props.onSelectPlaces([p.key])}
          >
            {'pin ' + p.name}
          </button>
        ))}
      </div>
    ),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const pick = (name: string, lat = 13.71, lon = 100.5, country_code = 'TH') =>
  locationForViewer({ name, display_name: name, lat, lon, country_code }, true)!;
const pond = pick('River Park');
const airport = pick('Island Airport');
const town = pick('小村');
const unknown = pick('Zero');
const conflict = pick('曼谷', 13.71, 100.5, 'FR');
const ambiguous = locationForViewer(
  {
    ...pick('香港', 22.28, 114.17, 'CN'),
    place: undefined,
    names: { zh: '灣仔', en: 'Hong Kong' },
  },
  true
)!;
const id = 'a'.repeat(24);
const trip = {
  id,
  name: 'Review trip',
  start_date: '2026-04-01',
  end_date: '2026-04-07',
  hash_code: 'original',
  destination_location: pond,
  role: 'admin',
} as TripWithMembers;
function row(p: Location, n: number, tripId = id): VisitedPlace {
  return {
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    place: p.place,
    placeReview: p.placeReview,
    reviewInfo: p.reviewInfo,
    reviewTarget: String(n).padStart(24, '0') + ':1:0',
    weight: 1,
    planned: false,
    tripIds: [tripId],
    records: [{ tripId, dayNumber: n, lat: p.lat, lon: p.lon, source: 'day' }],
  };
}
const rows = [
  row(airport, 1),
  row(pond, 2),
  row(pond, 3),
  row(town, 4),
  row(unknown, 5),
  row(ambiguous, 6),
  row(conflict, 7),
];
function mount(role: 'admin' | 'member' = 'admin', data = rows, trips = [trip]) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  mock.read.mockReturnValue({ data });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
        <TripMapView trips={trips.map((trip) => ({ ...trip, role }))} loading={false} error="" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { invalidate, user: userEvent.setup() };
}
it('keeps identical observations on one review pin, syncs the rail and never fabricates heat', async () => {
  const { user } = mount('member');
  expect(screen.getByText('已出發 1 趟 · 地點待確認')).toBeVisible();
  expect(screen.getByText('待確認的行程日 7 天')).toBeVisible();
  expect(screen.getByText('原座標標記 6 個')).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'pin River Park' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'pin River Park' }));
  expect(screen.getByText('8 筆地點待確認').closest('details')).toHaveAttribute('open');
  expect(screen.getByText(/相同選點共 3 筆/)).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  await user.click(screen.getByRole('button', { name: /^Island Airport/ }));
  expect(screen.getByRole('button', { name: 'pin Island Airport' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(screen.getByTestId('map')).not.toHaveTextContent('管理員');
  expect(mock.confirm).not.toHaveBeenCalled();
});
it('prefers pending plan pins over an empty past and still respects an explicit tab choice', async () => {
  const empty = { ...trip, id: 'old', destination_location: null };
  const future = { ...trip, start_date: '2099-07-01', end_date: '2099-07-07' };
  const { user } = mount('member', [row(town, 1)], [empty, future]);
  const planned = screen.getByRole('button', { name: '計畫' });
  expect(planned).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'pin 小村' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: '足跡' }));
  expect(planned).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByRole('button', { name: 'pin 小村' })).toBeNull();
  await user.click(planned);
  expect(screen.getByRole('button', { name: 'pin 小村' })).toBeVisible();
});
it('applies type, country, query and sort to pending rows and their pins', async () => {
  const { user } = mount();
  await user.click(screen.getByRole('button', { name: /排序方式/ }));
  const types = screen.getByLabelText('地點類型');
  for (const [filter, match] of [
    ['towns', '小村'],
    ['airports', 'Island Airport'],
    ['sights', 'River Park'],
  ]) {
    await user.selectOptions(types, filter);
    expect(screen.getByText('已出發 1 趟 · 地點待確認')).toBeVisible();
    expect(screen.getAllByRole('button', { name: /^pin / }).map((el) => el.textContent)).toEqual([
      'pin ' + match,
    ]);
  }
  await user.selectOptions(types, 'cities');
  expect(screen.queryByText('pin Island Airport')).toBeNull();
  expect(screen.queryByText('pin 小村')).toBeNull();
  await user.selectOptions(types, 'all');
  await user.selectOptions(screen.getByLabelText('篩選國家與地區'), 'HK');
  expect(screen.getByText('pin 香港')).toBeVisible();
  expect(screen.queryByText('pin 曼谷')).toBeNull();
  await user.type(screen.getByRole('searchbox'), '灣仔');
  expect(screen.getByText('1 筆地點待確認')).toBeVisible();
  await user.clear(screen.getByRole('searchbox'));
  await user.selectOptions(screen.getByLabelText('篩選國家與地區'), '');
  await user.click(screen.getByText('8 筆地點待確認'));
  const first = () => screen.getAllByRole('button', { name: /\d+\.\d{4},/ })[0];
  await user.selectOptions(screen.getByLabelText('排序方式'), 'days');
  expect(first()).toHaveTextContent('River Park');
  await user.selectOptions(screen.getByLabelText('排序方式'), 'name');
  expect(first()).toHaveTextContent('小村');
});
it('selects only eligible choices and submits exact reviewed targets in one call', async () => {
  const { user, invalidate } = mount();
  mock.confirm.mockResolvedValue({ success: true, data: { confirmed: 7 } });
  await user.click(screen.getByText('8 筆地點待確認'));
  await user.click(screen.getByText('全選可直接保留的地點'));
  expect(screen.getByText('確認所選 6 筆')).toBeEnabled();
  await user.selectOptions(screen.getByLabelText('確認「香港」的地點'), 'hk:wan-chai');
  expect(mock.confirm).not.toHaveBeenCalled();
  await user.click(screen.getByText('確認所選 7 筆'));
  expect(mock.confirm).toHaveBeenCalledOnce();
  const submitted = mock.confirm.mock.calls[0][0];
  expect(submitted.tripId).toBe(id);
  expect(submitted.selections).toHaveLength(7);
  expect(submitted.selections).toContainEqual({
    target: 'destination',
    fingerprint: pond.reviewInfo!.fingerprint,
    placeId: pond.reviewInfo!.choices[0].id,
  });
  expect(submitted.selections).toContainEqual(
    expect.objectContaining({ target: rows[5].reviewTarget, placeId: 'hk:wan-chai' })
  );
  expect(JSON.stringify(submitted)).not.toMatch(/River Park|lat|lon|display_name/);
  await waitFor(() => expect(mock.toast).toHaveBeenCalledWith({ title: '已確認 7 筆地點' }));
  for (const key of [
    tripKeys.list,
    tripKeys.visitedPlaces,
    tripKeys.itinerary(trip.hash_code),
    tripKeys.detail(id),
  ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: key });
});
it('opens pending items from a mixed summary and drops choices when the filter changes', async () => {
  const { user } = mount('admin', [...rows, row(pick('曼谷'), 8)]);
  await user.click(screen.getByRole('button', { name: '待確認 8 筆' }));
  const summary = screen.getByText('8 筆地點待確認');
  expect(summary).toHaveFocus();
  expect(summary.closest('details')).toHaveAttribute('open');
  await user.click(screen.getByText('全選可直接保留的地點'));
  expect(screen.getByText('確認所選 6 筆')).toBeEnabled();
  await user.type(screen.getByRole('searchbox'), 'Island');
  expect(screen.getByText('確認所選 0 筆')).toBeDisabled();
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(mock.confirm).not.toHaveBeenCalled();
});
it('sorts pending evidence by recency and day count across trips without merging trips', () => {
  const other = { ...trip, id: 'b', start_date: '2026-06-01' };
  const data = [...rows, row(pond, 1, 'b')];
  const model = (sort: 'recent' | 'days') =>
    footprints([trip, other], data, {
      ...defaultFilters,
      sort,
      today: '2027-01-01',
      locale: 'en',
      countries: null,
    }).past;
  expect(model('recent').reviewGroups[0].tripId).toBe('b');
  expect(model('days').reviewGroups[0]).toMatchObject({ tripId: id, weight: 2 });
  expect(model('days')).toMatchObject({ days: 0, stays: 0, cities: 0 });
});
