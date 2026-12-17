import { z } from 'zod';

// Minutes east of UTC, measured on the device. Only the reporting cut-off is localized.
// Expense, trip and rate dates are stored calendar days and must never be shifted.
export const utcOffsetMinutes = z.number().int().min(-720).max(840);

export function localReportDay(instant: number, offsetMinutes = 0): string {
  return new Date(instant + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function parseOffsetParameter(value: string | null) {
  if (value === null) return 0;
  return /^-?\d{1,3}$/.test(value) ? utcOffsetMinutes.safeParse(Number(value)).data : undefined;
}
