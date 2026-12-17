import { spendingPreset } from '@travel-budget/contracts';

export type StatsPreset = 'month' | 'year' | 'last30' | 'all';
export type StatsPeriod = StatsPreset | { startDate: string; endDate: string };

/** Explicit dates are fixed bookmarks, even when they coincide with a rolling preset. */
export function readStatsPeriod(params: URLSearchParams): StatsPeriod {
  const preset = params.get('preset');
  if (preset === 'all' || preset === 'month' || preset === 'year' || preset === 'last30')
    return preset;
  const startDate = params.get('start') ?? '';
  const endDate = params.get('end') ?? '';
  return startDate || endDate ? { startDate, endDate } : 'month';
}

export function statsDateRange(period: StatsPeriod, today: string) {
  if (typeof period !== 'string') return period;
  if (period !== 'last30') return spendingPreset(period, today);
  const start = new Date(today + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - 29);
  return { startDate: start.toISOString().slice(0, 10), endDate: today };
}
