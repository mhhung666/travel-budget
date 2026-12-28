import { createHash } from 'node:crypto';
import { Types, type PipelineStage } from 'mongoose';
import type { Ledger } from '@travel-budget/contracts';
import type { z } from 'zod';
import { Expense } from '@/models';
import type { ExpenseDetail, StatsExpensePage } from '@/types';
import type { personalStatsPageSchema } from './validation';
import { baseCurrency, ledgerOf, LedgerError } from './ledger';
import { roundMoney } from './money';
import { convertShare, readShareRates, type LedgerShare } from './personalSpending';
import type { ReportRates } from './reportingRates';
import {
  decodeStatsExpenseCursor,
  encodeStatsExpenseCursor,
  type StatsExpenseCursor,
} from './statsExpenseCursor';
import {
  buildStatsExpensePagePipeline,
  personalSplitStages,
  splitMemberFilter,
} from './statsExpenseQuery';
import { personalExpenseRows } from './personalExpenseRead';

const PAGE_SIZE = 20;
type Trip = { _id: Types.ObjectId; name: string; baseCurrency?: string };
type Options = z.infer<typeof personalStatsPageSchema>;
type Row = {
  _id: Types.ObjectId;
  date: Date;
  description?: string;
  category?: string;
  tags?: string[];
  trip: Types.ObjectId;
  baseCurrency?: string;
  shareAmount: number;
};

const fields: PipelineStage = {
  $project: {
    date: 1,
    description: 1,
    category: 1,
    tags: 1,
    trip: 1,
    baseCurrency: 1,
    shareAmount: '$splits.shareAmount',
  },
};

async function details(
  rows: Row[],
  names: Map<string, string>,
  options: Options
): Promise<ExpenseDetail[]> {
  const shares = rows.map((row) => ({
    date: row.date.toISOString().slice(0, 10),
    currency: baseCurrency(row),
    shareAmount: roundMoney(row.shareAmount),
  }));
  const rates = options.displayCurrency
    ? await readShareRates(
        shares,
        options.displayCurrency,
        options.ratesAsOf,
        options.offsetMinutes
      )
    : null;
  return rows.map((row, i) => ({
    ledger: ledgerOf(row),
    id: row._id.toString(),
    date: shares[i].date,
    description: row.description || '',
    amount: shares[i].shareAmount,
    tripName: names.get(row.trip.toString()) ?? '',
    tripId: row.trip.toString(),
    category: row.category || 'other',
    tags: row.tags ?? [],
    ...(rates ? { conversion: convertShare(shares[i], rates) } : {}),
  }));
}

function cents(item: ExpenseDetail) {
  const amount = item.conversion?.displayAmount;
  // A new unpriced expense may have arrived after the summary. Do not rank partial data.
  if (amount == null) throw new LedgerError('VALIDATION_ERROR');
  return Math.round(amount * 100);
}

/** Read normalized shares in batches. Keep only the next page and its lookahead,
 * comparing rounded display cents across the entire matching set before applying the limit.
 */
async function amountPage(
  match: Record<string, unknown>,
  userId: Types.ObjectId,
  names: Map<string, string>,
  options: Options,
  cursor: StatsExpenseCursor | null
) {
  const direction = options.sort === 'amountAsc' ? 1 : -1;
  const candidates: ExpenseDetail[] = [];
  const compare = (item: ExpenseDetail, value: number, id: string) =>
    direction * (cents(item) - value || (item.id === id ? 0 : item.id > id ? 1 : -1));
  const consume = async (batch: Row[]) => {
    for (const item of await details(batch, names, options)) {
      const value = cents(item);
      if (cursor && compare(item, Number(cursor.value), cursor.id) <= 0) continue;
      const index = candidates.findIndex((other) => compare(other, value, item.id) > 0);
      if (index < 0) candidates.push(item);
      else candidates.splice(index, 0, item);
      if (candidates.length > PAGE_SIZE + 1) candidates.pop();
    }
  };
  const batch: Row[] = [];
  const rows = Expense.aggregate<Row>([
    { $match: match },
    ...personalSplitStages(userId),
    fields,
  ]).cursor({ batchSize: 500 });
  for await (const row of rows) {
    batch.push(row);
    if (batch.length === 500) await consume(batch.splice(0));
  }
  if (batch.length) await consume(batch);
  return candidates;
}

function pageScope(actor: string, trips: Trip[], options: Options) {
  const { filters = {}, displayCurrency, ratesAsOf } = options;
  const { tripId, expenseId, category, tag, periodStart, periodEnd } = filters;
  return createHash('sha256')
    .update(
      JSON.stringify([
        actor,
        displayCurrency,
        ratesAsOf,
        options.offsetMinutes ?? 0,
        options.startDate,
        options.endDate,
        tripId,
        expenseId,
        filters.itemId,
        category,
        tag,
        periodStart,
        periodEnd,
        trips.map((t) => t._id.toString()).sort(),
      ])
    )
    .digest('base64url');
}

// Reuse the authorized overview rows and its exact rates. Bound the selection
// to a single page and match MongoDB's date / ObjectId order, including ties.
export function newestStatsPage(
  actor: string,
  trips: Trip[],
  ledger: Ledger | undefined,
  options: Options,
  source: {
    rows: { date: Date; baseCurrency?: string }[];
    details: ExpenseDetail[];
    shares: LedgerShare[];
    rates?: ReportRates;
  }
): StatsExpensePage {
  const { rows, details, shares, rates } = source;
  const newest: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const date = rows[i].date.getTime();
    const at = newest.findIndex(
      (j) =>
        date > rows[j].date.getTime() ||
        (date === rows[j].date.getTime() && details[i].id > details[j].id)
    );
    if (at < 0) {
      if (newest.length < PAGE_SIZE) newest.push(i);
    } else {
      newest.splice(at, 0, i);
      if (newest.length > PAGE_SIZE) newest.pop();
    }
  }
  const last = newest[PAGE_SIZE - 1];
  return {
    ledger,
    displayCurrency: options.displayCurrency,
    items: newest.map((i) => ({
      ...details[i],
      ledger: ledgerOf(rows[i]),
      amount: shares[i].shareAmount,
      ...(rates ? { conversion: convertShare(shares[i], rates) } : {}),
    })),
    nextCursor:
      rows.length <= PAGE_SIZE
        ? null
        : encodeStatsExpenseCursor({
            sort: 'dateDesc',
            scope: pageScope(actor, trips, options),
            baseCurrency: ledger?.baseCurrency,
            value: rows[last].date.toISOString(),
            id: details[last].id,
          }),
  };
}

export async function readStatsPage(
  actor: string,
  trips: Trip[],
  ledger: Ledger | undefined,
  options: Options
): Promise<StatsExpensePage> {
  const { filters = {}, sort = 'dateDesc', displayCurrency, cursor: token } = options;
  const { tripId, expenseId, category, tag, periodStart, periodEnd } = filters;
  const scope = pageScope(actor, trips, options);
  const cursor = token ? decodeStatsExpenseCursor(token, sort, ledger?.baseCurrency, scope) : null;
  if (token && !cursor) throw new LedgerError('VALIDATION_ERROR');

  const selected = tripId ? trips.filter((t) => t._id.toString() === tripId) : trips;
  const empty = { ledger, displayCurrency, items: [], nextCursor: null };
  if (!selected.length || (expenseId && !Types.ObjectId.isValid(expenseId))) return empty;
  const userId = new Types.ObjectId(actor);
  const match: Record<string, unknown> = {
    trip: { $in: selected.map((t) => t._id) },
    'splits.user': splitMemberFilter(userId),
  };
  if (expenseId) match._id = new Types.ObjectId(expenseId);
  if (category) match.category = category;
  if (tag) match.tags = tag;
  // A monthly bucket may straddle the selected range. Never broaden the outer filter.
  const start = [options.startDate, periodStart].filter(Boolean).sort().at(-1);
  const end = [options.endDate, periodEnd].filter(Boolean).sort()[0];
  if (start || end)
    match.date = {
      ...(start ? { $gte: new Date(`${start}T00:00:00.000Z`) } : {}),
      ...(end ? { $lte: new Date(`${end}T23:59:59.999Z`) } : {}),
    };
  if (filters.itemId) {
    // Resolve the anchor against this member and the original report range only. A period
    // or trip filter may narrow the group even when the anchor itself is on a different day.
    const [anchor] = await personalExpenseRows<{ category?: string; description?: string }>(
      actor,
      trips.map((t) => t._id),
      { category: 1, description: 1 },
      {
        expenseId: filters.itemId,
        ...(options.startDate || options.endDate
          ? {
              date: {
                ...(options.startDate ? { $gte: new Date(options.startDate) } : {}),
                ...(options.endDate ? { $lte: new Date(options.endDate + 'T23:59:59.999Z') } : {}),
              },
            }
          : {}),
      }
    );
    if (!anchor?.description || (category && category !== (anchor.category || 'other')))
      return empty;
    match.description = anchor.description;
    match.category =
      (anchor.category || 'other') === 'other' ? { $in: ['other', null, ''] } : anchor.category;
  }
  const amountSort = sort === 'amountAsc' || sort === 'amountDesc';
  const convertedSort =
    amountSort && displayCurrency && selected.some((t) => baseCurrency(t) !== displayCurrency);
  const names = new Map(selected.map((t) => [t._id.toString(), t.name]));
  let items: ExpenseDetail[];
  let value: number | string | undefined;
  if (convertedSort) {
    items = await amountPage(match, userId, names, options, cursor);
    if (items.length > PAGE_SIZE) value = cents(items[PAGE_SIZE - 1]);
  } else {
    const pipeline = buildStatsExpensePagePipeline({
      match,
      userId,
      sort,
      cursor,
      pageSize: PAGE_SIZE,
    });
    const rows = await Expense.aggregate<Row>([...pipeline, fields]);
    items = await details(rows, names, options);
    if (items.length > PAGE_SIZE) {
      const last = rows[PAGE_SIZE - 1];
      value = amountSort ? last.shareAmount : last.date.toISOString();
    }
  }
  const nextCursor =
    value === undefined
      ? null
      : encodeStatsExpenseCursor({
          sort,
          scope,
          baseCurrency: ledger?.baseCurrency,
          value,
          id: items[PAGE_SIZE - 1].id,
        });
  return { ledger, displayCurrency, items: items.slice(0, PAGE_SIZE), nextCursor };
}
