import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useLocalDay } from '@/hooks/useLocalDay';
import { statsDateRange } from '@/lib/statsPeriod';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('refreshes an open report at device midnight and cleans up the next timer', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59, 800));
  const { result, unmount } = renderHook(() => useLocalDay());
  expect(result.current.day).toBe('2026-12-31');
  act(() => vi.advanceTimersByTime(300));
  expect(result.current.day).toBe('2027-01-01');
  expect(result.current.offsetMinutes).toBe(-new Date().getTimezoneOffset());
  expect(statsDateRange('year', result.current.day)).toEqual({
    startDate: '2027-01-01',
    endDate: '2027-01-01',
  });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('counts the last 30 calendar days inclusively across leap days and DST dates', () => {
  expect(statsDateRange('last30', '2024-03-01').startDate).toBe('2024-02-01');
  expect(statsDateRange('last30', '2026-03-09').startDate).toBe('2026-02-08');
});
