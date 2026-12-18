/** Calendar dates are stored at UTC midnight. Do not shift January 1 to the previous year. */
export function mapYears(start?: Date | string | null, end?: Date | string | null): number[] {
  if (!start && !end) return [];
  const a = new Date((start ?? end)!).getUTCFullYear();
  const b = new Date((end ?? start)!).getUTCFullYear();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return [];
  return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => Math.min(a, b) + i);
}
export function mapInYear(
  start: Date | string | null | undefined,
  end: Date | string | null | undefined,
  year?: number | null
) {
  return year == null || mapYears(start, end).includes(year);
}
