import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tripKeys } from '@/hooks/queries/keys';
import { dateFromLocalDateKey, isPlannedTrip, localDateKey } from '@/lib/tripStatus';

const mocks = vi.hoisted(() => ({
  tripFind: vi.fn(),
  aggregate: vi.fn(),
  getVisitedPlaces: vi.fn(),
  updateTrip: vi.fn(),
}));

vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/actions/withAuth', async (original) => ({
  ...(await original<typeof import('@/actions/withAuth')>()),
  withLedgerAuth:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn({ userId: 'viewer' }, ...args),
}));
vi.mock('@/models', () => ({
  Trip: { find: mocks.tripFind },
  ItineraryDay: { aggregate: mocks.aggregate },
  Photo: {},
}));
vi.mock('@/lib/storage', () => ({ presignGetStable: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/actions', () => ({
  getVisitedPlaces: mocks.getVisitedPlaces,
  updateTrip: mocks.updateTrip,
  deleteTrip: vi.fn(),
  regenerateHashCode: vi.fn(),
  archiveTrip: vi.fn(),
  unarchiveTrip: vi.fn(),
  setTripBudget: vi.fn(),
  setTripCurrencySettings: vi.fn(),
}));

import { getVisitedPlaces } from '@/actions/map.actions';
import { readMemberMap } from '@/lib/memberFootprints';
import { useVisitedPlaces } from '@/hooks/queries/useVisitedPlaces';
import { useTripMutations } from '@/hooks/queries/useTripMutations';

const ORIGINAL_TZ = process.env.TZ;
let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
  vi.useRealTimers();
});

describe('planned trips use the browser calendar day on both sides', () => {
  it('preserves per-trip day evidence for Web places and keeps native stops unchanged', async () => {
    const trips = ['a', 'b'].map((_id) => ({ _id, startDate: new Date('2025-01-01') }));
    mocks.tripFind.mockReturnValue({ select: () => ({ lean: async () => trips }) });
    const point = { name: 'Bangkok', lat: 13.71, lon: 100.5, planned: false };
    const single = {
      ...point,
      tripIds: ['a'],
      weight: 1,
      records: [{ tripId: 'a', source: 'day', dayNumber: 5 }],
    };
    const day = (trip: string, dayNumber: number) => ({
      trip,
      dayNumber,
      planned: false,
      pins: [{ source: 'day', point: { ...point, country_code: 'TH' } }],
    });
    mocks.aggregate.mockResolvedValueOnce([day('a', 5), day('a', 1), day('b', 2)]);
    const result = await getVisitedPlaces({ today: '2025-02-01' });
    const projection = mocks.aggregate.mock.calls[0][0].at(-1).$project;
    expect(projection.dayNumber).toBe(1);
    const activity = projection.pins.$concatArrays[1].$map.in;
    expect(activity).not.toHaveProperty('title');
    expect(activity).not.toHaveProperty('ticketDetails');
    const { route, ...withoutCodes } = activity;
    expect(JSON.stringify(withoutCodes)).not.toMatch(
      /confirmationCode|attachments|note|locationName/
    );
    expect(activity).not.toHaveProperty('fromLocation');
    expect(JSON.stringify(activity)).not.toMatch(
      /confirmationCode|attachments|note|fromLocation\.(?:name|display_name)/
    );
    // Only the two IATA captures may leave the database, never the fallback label.
    expect(route.$let.in.$cond.slice(1)).toEqual(['$$pair.captures', null]);
    expect(route.$let.vars.pair.$ifNull[0].$cond[1].$regexFind).toMatchObject({
      input: '$$activity.locationName',
      regex: expect.stringMatching(/^\^.*\$$/),
    });
    if (!result.success) throw new Error(result.error);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].records).toMatchObject([
      { tripId: 'a', dayNumber: 5 },
      { tripId: 'a', dayNumber: 1 },
      { tripId: 'b', dayNumber: 2 },
    ]);
    expect(result.data[0].weight).toBe(3);

    mocks.aggregate.mockResolvedValueOnce([single]);
    const map = await readMemberMap('viewer', '2025-02-01');
    expect(mocks.aggregate.mock.calls[1][0][2].$group).not.toHaveProperty('dayNumbers');
    expect(map.trips[0].stops).toEqual([{ name: 'Bangkok', lat: 13.71, lon: 100.5, days: 1 }]);
  });

  it('parses only exact local date keys', () => {
    expect(localDateKey(new Date(2026, 8, 18, 1))).toBe('2026-09-18');
    expect(dateFromLocalDateKey('2026-09-18')?.getDate()).toBe(18);
    expect(dateFromLocalDateKey('2026-09-18T00:00')).toBeNull();
    expect(dateFromLocalDateKey('2026-02-30')).toBeNull();
  });

  it("classifies with the browser's day even when the server clock is still on the previous UTC day", async () => {
    // 台灣 2026-09-18 01:00 = UTC 2026-09-17 17:00；伺服器跑在 UTC。
    process.env.TZ = 'UTC';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-17T17:00:00Z'));
    const trip = {
      _id: 'trip-1',
      startDate: new Date('2026-09-18T00:00:00Z'),
      endDate: new Date('2026-09-20T00:00:00Z'),
    };
    mocks.tripFind.mockReturnValue({ select: () => ({ lean: async () => [trip] }) });
    mocks.aggregate.mockResolvedValue([]);
    const plannedIds = () => mocks.aggregate.mock.calls.at(-1)![0][1].$addFields.planned.$in[1];

    await getVisitedPlaces({ year: null, today: '2026-09-18' });
    expect(plannedIds()).toEqual([]);
    // 瀏覽器端對目的地的判斷，與伺服器收到同一天時一致。
    expect(isPlannedTrip('2026-09-18', '2026-09-20', dateFromLocalDateKey('2026-09-18')!)).toBe(
      false
    );

    // 沒帶或帶錯格式才退回伺服器時間（仍是 09-17，所以算計畫中）。
    await getVisitedPlaces({ year: null, today: 'bogus' });
    expect(plannedIds()).toEqual(['trip-1']);
  });

  it('sends the local day to the server and keys the cache by it', async () => {
    mocks.getVisitedPlaces.mockResolvedValue({ success: true, data: [] });
    renderHook(() => useVisitedPlaces(true, 2026, '2026-09-18'), { wrapper });

    await waitFor(() =>
      expect(mocks.getVisitedPlaces).toHaveBeenCalledWith({ year: 2026, today: '2026-09-18' })
    );
    expect(client.getQueryState([...tripKeys.visitedPlaces, 2026, '2026-09-18'])).toBeDefined();
  });
});

describe('changing trip dates refreshes map classification', () => {
  it('invalidates visited places for every year when dates change', async () => {
    mocks.updateTrip.mockResolvedValue({ success: true, data: { id: 'trip' } });
    const { result } = renderHook(() => useTripMutations('trip'), { wrapper });
    const allYears = [...tripKeys.visitedPlaces, 'all', '2026-09-17'];
    const oneYear = [...tripKeys.visitedPlaces, 2026, '2026-09-17'];

    client.setQueryData(allYears, []);
    client.setQueryData(oneYear, []);
    await act(() => result.current.update.mutateAsync({ name: 'Renamed' } as never));
    expect(client.getQueryState(allYears)?.isInvalidated).toBe(false);

    await act(() => result.current.update.mutateAsync({ start_date: '2099-01-01' } as never));
    expect(client.getQueryState(allYears)?.isInvalidated).toBe(true);
    expect(client.getQueryState(oneYear)?.isInvalidated).toBe(true);
  });
});
