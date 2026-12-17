import { localReportDay } from '@travel-budget/contracts';
import mongoose from 'mongoose';
import { dbConnect } from './mongodb';
import { dateForDayNumber, dayDiff, isCalendarDate } from './itineraryDayTarget';
import { isSupportedCurrency } from '@/constants/currencies';
import { rebaseReferenceRates } from './referenceRateMath';

const SOURCE = 'frankfurter-v2-blend';
const LOOKBACK = 7;
const WINDOW_DAYS = 180;
const MAX_WINDOWS = 12;
const CONCURRENCY = 3;
const QUOTES_PER_WINDOW = 8;

interface StoredRate {
  _id: string;
  source: string;
  currency: string;
  quoteDate: string;
  twdPerUnit: number;
  storedAt: Date;
}

export type RateNeed = { date: string; currency: string };
export type ReportQuote = { rate: number; quoteDate: string | null };
export type ReportRates = {
  asOf: number;
  today: string;
  quote: (need: RateNeed) => ReportQuote | null;
};

type Window = { from: string; to: string; codes: string[] };
type DailyRates = Map<string, Record<string, number>>;

function rateWindows(missing: RateNeed[], target: string) {
  // Group nearby dates. Never ask for a whole multi-year range to fill two remote dates.
  const windows: Window[] = [];
  let codes = new Set<string>();
  let from = '';
  let to = '';
  const flush = () => {
    const ordered = [...codes].sort();
    for (let i = 0; i < ordered.length; i += QUOTES_PER_WINDOW)
      windows.push({ from, to, codes: ordered.slice(i, i + QUOTES_PER_WINDOW) });
    codes = new Set();
  };
  for (const { date, currency } of missing.sort((a, b) => b.date.localeCompare(a.date))) {
    if (!to || dayDiff(date, to) >= WINDOW_DAYS) {
      flush();
      to = date;
    }
    from = dateForDayNumber(date, 1 - LOOKBACK);
    if (currency !== 'TWD') codes.add(currency);
    if (target !== 'TWD') codes.add(target);
  }
  flush();
  return windows.slice(0, MAX_WINDOWS);
}

async function fetchWindow(
  { from, to, codes }: Window,
  signal: AbortSignal
): Promise<StoredRate[] | null> {
  const params = new URLSearchParams({ base: 'TWD', from, to, quotes: codes.join(',') });
  const rows: StoredRate[] = [];
  let data: unknown;
  try {
    const response = await fetch(`https://api.frankfurter.dev/v2/rates?${params}`, {
      next: { revalidate: 900 },
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    });
    // Only transient failures may spend a spare request. Never retry rate limits or invalid input.
    if (!response.ok) return response.status >= 500 ? null : rows;
    data = await response.json();
  } catch {
    // A reporting outage must leave the original, authorized ledger shares available.
    return null;
  }
  if (!Array.isArray(data)) return rows;
  const storedAt = new Date();
  for (const row of data) {
    if (
      row?.base !== 'TWD' ||
      !codes.includes(row.quote) ||
      !isCalendarDate(row.date) ||
      row.date < from ||
      row.date > to ||
      typeof row.rate !== 'number' ||
      !Number.isFinite(row.rate) ||
      row.rate <= 0 ||
      !Number.isFinite(1 / row.rate)
    )
      continue;
    rows.push({
      _id: `${SOURCE}:${row.quote}:${row.date}`,
      source: SOURCE,
      currency: row.quote,
      quoteDate: row.date,
      twdPerUnit: 1 / row.rate,
      storedAt,
    });
  }
  return rows;
}

function findQuote(
  days: DailyRates,
  { date, currency }: RateNeed,
  target: string,
  today: string
): ReportQuote | null {
  if (currency === target) return { rate: 1, quoteDate: null };
  if (date > today || !isCalendarDate(date)) return null;
  for (let offset = 0; offset <= LOOKBACK; offset++) {
    const day = dateForDayNumber(date, 1 - offset);
    const rates = days.get(day);
    if (!rates?.[currency] || !rates[target]) continue;
    const snapshot = {
      provider: 'Frankfurter' as const,
      rates,
      dates: { [currency]: day, [target]: day },
    };
    const rate = rebaseReferenceRates(snapshot, target, [currency]).rates[currency];
    if (rate) return { rate, quoteDate: day };
  }
  return null;
}

/**
 * Only call with dates and ledger units from authorized expense rows. Stored quotes are
 * first-writer-wins. Detail pages reuse the summary's cutoff and never fetch newer rates.
 */
export async function readReportRates(
  needs: RateNeed[],
  target: string,
  cutoff?: number,
  offsetMinutes = 0
): Promise<ReportRates> {
  if (!isSupportedCurrency(target)) throw new Error('Unsupported reporting currency');
  let asOf = cutoff ?? Date.now();
  let today = localReportDay(asOf, offsetMinutes);
  const days: DailyRates = new Map();
  const required = new Map<string, RateNeed>();
  for (const need of needs) {
    if (need.currency === target || need.date > today || !isCalendarDate(need.date)) continue;
    if (!isSupportedCurrency(need.currency)) throw new Error('Unsupported source currency');
    required.set(need.date + need.currency, need);
  }
  if (required.size) {
    await dbConnect();
    const collection = mongoose.connection.db!.collection<StoredRate>('fxDailyRates');
    const codes = new Set([target]);
    const dates = new Set<string>();
    for (const { currency, date } of required.values()) {
      codes.add(currency);
      for (let offset = 0; offset <= LOOKBACK; offset++)
        dates.add(dateForDayNumber(date, 1 - offset));
    }
    codes.delete('TWD');
    const load = async () => {
      const rows = collection.find({
        source: SOURCE,
        currency: { $in: [...codes] },
        quoteDate: { $in: [...dates] },
        storedAt: { $lte: new Date(asOf) },
      });
      for await (const row of rows) {
        if (!Number.isFinite(row.twdPerUnit) || row.twdPerUnit <= 0) continue;
        const rates = days.get(row.quoteDate) ?? { TWD: 1 };
        rates[row.currency] = row.twdPerUnit;
        days.set(row.quoteDate, rates);
      }
    };
    await load();
    if (cutoff === undefined) {
      // On a long history, retrying a whole set of holiday dates must not use up
      // the request budget before unpriced expenses have a chance to load.
      const missing: RateNeed[] = [];
      const fallback: RateNeed[] = [];
      for (const need of required.values()) {
        const day = days.get(need.date);
        if (day?.[need.currency] && day[target]) continue;
        if (findQuote(days, need, target, today)) fallback.push(need);
        else missing.push(need);
      }
      const queue = rateWindows(missing, target);
      if (queue.length < MAX_WINDOWS)
        queue.push(...rateWindows(fallback, target).slice(0, MAX_WINDOWS - queue.length));
      if (queue.length) {
        const signal = AbortSignal.timeout(8000);
        let spare = MAX_WINDOWS - queue.length;
        async function worker() {
          while (queue.length && !signal.aborted) {
            const batch = queue.shift();
            if (!batch) return;
            let values = await fetchWindow(batch, signal);
            if (values === null && spare > 0 && !signal.aborted) {
              spare--;
              values = await fetchWindow(batch, signal);
            }
            if (!values?.length) continue;
            try {
              await collection.bulkWrite(
                values.map((row) => ({
                  updateOne: {
                    filter: { _id: row._id },
                    update: { $setOnInsert: row },
                    upsert: true,
                  },
                })),
                { ordered: false }
              );
            } catch (error) {
              if (!(error instanceof mongoose.mongo.MongoBulkWriteError && error.code === 11000))
                throw error;
            }
          }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
        // Another request may have won the race. Use the persisted rate, never the response.
        asOf = Date.now();
        today = localReportDay(asOf, offsetMinutes);
        await load();
      }
    }
  }
  // Thousands of shares may use the same pair and day. Only resolve each quote once.
  const memo = new Map<string, ReportQuote | null>();
  return {
    asOf,
    today,
    quote(need) {
      const key = need.date + need.currency;
      if (!memo.has(key)) memo.set(key, findQuote(days, need, target, today));
      return memo.get(key) ?? null;
    },
  };
}
