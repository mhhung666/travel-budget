import { afterEach, expect, it, vi } from 'vitest';
import { spendingPreset } from '@travel-budget/contracts';
import { useLocalClock } from '@/providers/useLocalClock';
import { localDate } from '@/i18n/format';
import { useTrip, useTripOverview } from './queries';

const h = vi.hoisted(() => ({
  state: undefined as unknown,
  cleanup: undefined as undefined | (() => void),
  foreground: () => {},
  remove: vi.fn(),
  key: [] as unknown[],
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: () => unknown) => {
    h.state ??= initial();
    return [
      h.state,
      (value: unknown) => {
        h.state = value;
      },
    ];
  },
  useEffect: (setup: () => () => void) => {
    h.cleanup ??= setup();
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_: string, update: () => void) => {
      h.foreground = update;
      return { remove: h.remove };
    },
  },
}));
vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ manager: { api: { environment: 'local' } }, user: { id: 'member' } }),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    h.key = queryKey;
  },
}));
afterEach(() => {
  h.cleanup?.();
  h.cleanup = undefined;
  h.state = undefined;
  h.remove.mockClear();
  vi.useRealTimers();
});

it('changes the trip read at local midnight even if the screen opened a fraction of a second before', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 17, 23, 59, 59, 800));
  useTrip('trip');
  expect(h.key).toContain('2026-12-17');
  vi.advanceTimersByTime(200);
  useTrip('trip');
  expect(h.key).toContain(localDate());
});

it('recalculates month and year for the spending screen with the same device clock', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 31, 23, 59, 59, 800));
  expect(useLocalClock(localDate)).toBe('2026-01-31');
  vi.advanceTimersByTime(200);
  const day = useLocalClock(localDate);
  expect(spendingPreset('month', day)).toEqual({ startDate: '2026-02-01', endDate: '2026-02-01' });
  expect(spendingPreset('year', day)).toEqual({ startDate: '2026-01-01', endDate: '2026-02-01' });
  vi.setSystemTime(new Date(2027, 0, 1, 2));
  h.foreground();
  expect(useLocalClock(localDate)).toBe('2027-01-01');
});

it('uses the same local day for the schedule and the spending query at midnight and resume', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 17, 23, 59, 59, 800));
  const useOverviewTime = () => {
    const { now } = useTripOverview('trip');
    expect(h.key).toEqual(['local', 'member', 'trip', 'trip', localDate(now), 'v2']);
    expect(vi.getTimerCount()).toBe(1);
    return now;
  };
  expect(localDate(useOverviewTime())).toBe('2026-12-17');
  vi.advanceTimersByTime(200);
  expect(localDate(useOverviewTime())).toBe('2026-12-18');
  vi.advanceTimersByTime(60_000);
  expect(useOverviewTime().getMinutes()).toBe(1);
  vi.setSystemTime(new Date(2026, 11, 19, 11, 59, 55));
  h.foreground();
  expect(localDate(useOverviewTime())).toBe('2026-12-19');
  vi.advanceTimersByTime(5_000);
  expect(useOverviewTime().getHours()).toBe(12);
  h.cleanup?.();
  h.cleanup = undefined;
  expect(h.remove).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
