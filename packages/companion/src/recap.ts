import { dateSchema, remainingTripBudget } from '@travel-budget/contracts';

type Balance = { userId: string; totalPaid: number; totalOwed: number; balance: number };
type TripClose = {
  userId: string;
  today: string;
  startDate: string | null;
  endDate: string | null;
  currency: string;
  personalBudget: number | null;
  mySpent: number;
  myBalance?: number;
  expenseCount: number;
  settlement: {
    ledger?: { baseCurrency: string };
    totalExpenses: number;
    balances: readonly Balance[];
    payments: readonly unknown[];
  };
  transfers: readonly { fromId?: string; toId?: string }[];
};

/** Build a private closing statement, never a second settlement plan. A member may be
 * square while others still owe, including on old ledgers with no suggested transfers.
 * Refuse to combine stale landing and settlement totals.
 */
export function journeyRecap(input: TripClose) {
  const { startDate, endDate, today, settlement, transfers, userId, expenseCount } = input;
  if (
    !endDate ||
    !dateSchema.safeParse(endDate).success ||
    !dateSchema.safeParse(today).success ||
    endDate >= today ||
    settlement.ledger?.baseCurrency !== input.currency ||
    !userId ||
    !Number.isSafeInteger(expenseCount) ||
    expenseCount < 0
  )
    return null;
  const mine = settlement.balances.find((row) => row.userId === userId);
  if (
    !mine ||
    mine.totalOwed !== input.mySpent ||
    (input.myBalance !== undefined && mine.balance !== input.myBalance) ||
    (expenseCount === 0 && settlement.totalExpenses > 0)
  )
    return null;
  const days =
    startDate && dateSchema.safeParse(startDate).success && startDate <= endDate
      ? (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1
      : null;
  const outstanding =
    transfers.length > 0 || settlement.balances.some((b) => Math.abs(b.balance) >= 0.005);
  const empty = !outstanding && !expenseCount && !settlement.payments.length;
  const status = empty
    ? 'empty'
    : !outstanding
      ? 'settled'
      : mine.balance >= 0.005
        ? 'receive'
        : mine.balance <= -0.005
          ? 'pay'
          : 'others';
  return {
    status,
    days,
    expenseCount,
    average: days ? Math.round(Math.round(mine.totalOwed * 100) / days) / 100 : null,
    remaining: remainingTripBudget(input.personalBudget, mine.totalOwed),
    share: mine.totalOwed,
    paid: mine.totalPaid,
    total: settlement.totalExpenses,
    balance: Math.abs(mine.balance),
    mine: transfers.filter((t) => t.fromId === userId || t.toId === userId).length,
    transfers: transfers.length,
    payments: settlement.payments.length,
  } as const;
}

export type JourneyRecap = NonNullable<ReturnType<typeof journeyRecap>>;
