import { baseCurrency } from '@/lib/ledger';
import { moneyTotal, normalizeShares } from '@/lib/money';
import { readReportRates, type RateNeed, type ReportRates } from '@/lib/reportingRates';
import type { PersonalReport, ShareConversion } from '@/types';

export interface LedgerShare extends RateNeed {
  shareAmount: number;
}

type ShareExpense = {
  amount: number;
  date: Date;
  baseCurrency?: string;
  splits: { user: { toString(): string }; shareAmount: number }[];
};

/** Split normalization must happen in the ledger, before any display conversion. */
export function personalShare(expense: ShareExpense, userId: string): LedgerShare {
  const shares = normalizeShares(
    expense.amount,
    expense.splits.map((s) => s.shareAmount)
  );
  return {
    date: expense.date.toISOString().slice(0, 10),
    currency: baseCurrency(expense),
    shareAmount: shares[expense.splits.findIndex((s) => s.user?.toString() === userId)] ?? 0,
  };
}

export function readShareRates(
  shares: LedgerShare[],
  target: string,
  cutoff?: number,
  offsetMinutes = 0
) {
  return readReportRates(
    shares.filter((share) => share.shareAmount !== 0),
    target,
    cutoff,
    offsetMinutes
  );
}

export function convertShare(share: LedgerShare, rates: ReportRates): ShareConversion {
  // A member can carry a zero share after cent allocation. No rate is needed for zero.
  if (share.shareAmount === 0) return { displayAmount: 0, rate: null, quoteDate: null };
  const quote = rates.quote(share);
  if (!quote)
    return {
      displayAmount: null,
      rate: null,
      quoteDate: null,
      unavailableReason: share.date > rates.today ? 'future' : 'missing',
    };
  // Check the unrounded product before roundMoney can collapse a non-finite value to zero.
  return { ...quote, displayAmount: moneyTotal([share.shareAmount * quote.rate]) };
}

/** The report, annual review and every breakdown sum the same per-expense rounded values. */
export async function projectShares(
  shares: LedgerShare[],
  displayCurrency: string,
  offsetMinutes = 0,
  loadedRates?: ReportRates
) {
  const rates =
    loadedRates ?? (await readShareRates(shares, displayCurrency, undefined, offsetMinutes));
  const byCurrency = new Map<string, PersonalReport['byCurrency'][number]>();
  let includedCount = 0;
  let estimated = false;
  const amounts = shares.map((share) => {
    const { currency, shareAmount } = share;
    const bucket = byCurrency.get(currency) ?? {
      currency,
      amount: 0,
      count: 0,
      pendingAmount: 0,
      pendingCount: 0,
    };
    bucket.amount = moneyTotal([bucket.amount, shareAmount]);
    bucket.count++;
    const { displayAmount } = convertShare(share, rates);
    if (displayAmount === null) {
      bucket.pendingAmount = moneyTotal([bucket.pendingAmount, shareAmount]);
      bucket.pendingCount++;
    } else {
      includedCount++;
      if (shareAmount !== 0 && currency !== displayCurrency) estimated = true;
    }
    byCurrency.set(currency, bucket);
    return displayAmount;
  });
  const report: PersonalReport = {
    displayCurrency,
    ratesAsOf: rates.asOf,
    offsetMinutes,
    estimated,
    includedCount,
    totalCount: shares.length,
    status:
      includedCount === shares.length ? 'complete' : includedCount ? 'partial' : 'unavailable',
    byCurrency: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  };
  return { amounts, report };
}
