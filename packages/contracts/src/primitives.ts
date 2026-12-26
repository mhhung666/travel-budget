import { z } from 'zod';

export const idSchema = z.string().regex(/^[a-f\d]{24}$/i);
export const dateSchema = z.iso.date();
// Zod 4.6 requires seconds by default. Existing v2 payloads also allow HH:mmZ.
export const utcTimestampSchema = z.iso.datetime().or(z.iso.datetime({ precision: -1 }));
// One UUID per user-confirmed submission, reused by every retry of that submission.
export const clientRequestIdSchema = z.uuid();
export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/);
export const resourceRevisionSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const mutationIdentity = {
  client_request_id: clientRequestIdSchema.toLowerCase(),
  expected_revision: resourceRevisionSchema,
};

// Online equal expense entry; original currency is frozen alongside TWD shares.
export const MAX_EXPENSE_MEMBERS = 100;
export const MAX_EXPENSE_DESCRIPTION = 200;
/**
 * Largest TWD amount (and share) one new expense may carry. The backend's shared cent rounding adds
 * a tolerance proportional to the amount, so from about 8.8e12 (2^43) it no longer returns a value
 * on the cent grid unchanged: 10_000_000_000_000 becomes 10_000_000_000_000.01 and every further
 * rounding adds another cent. Staying thousands of times below that keeps preview, stored amount,
 * response and split sums identical to the cent. It is far above any real expense.
 */
export const MAX_EXPENSE_AMOUNT = 1_000_000_000;

// A TWD amount fits the cent grid when it is finite, within MAX_EXPENSE_AMOUNT and has at most two
// decimals: 33.34 passes; 33.345, 1e21 and 1_000_000_000.01 do not.
function onCentGrid(value: number): boolean {
  if (!Number.isFinite(value) || value > MAX_EXPENSE_AMOUNT) return false;
  return Math.round(value * 100) / 100 === value;
}

/** Strictly positive amount of at least 0.01. */
export const isPositiveCentAmount = (value: number) => value >= 0.01 && onCentGrid(value);
/** Share of an amount; 0.00 is a valid share (0.01 split three ways). */
export const isCentShare = (value: number) => value >= 0 && onCentGrid(value);

export const centAmount = z
  .number()
  .min(0.01)
  .max(MAX_EXPENSE_AMOUNT)
  .refine(isPositiveCentAmount, 'Use a positive amount with at most two decimals');
export const centShare = z
  .number()
  .min(0)
  .max(MAX_EXPENSE_AMOUNT)
  .refine(isCentShare, 'Use a non-negative share with at most two decimals');
export const noDuplicates = (values: string[]) => new Set(values).size === values.length;

/** Original foreign amount: cent precision, with safely representable integer cents. */
export const originalExpenseAmount = z
  .number()
  .finite()
  .min(0.01)
  .refine(
    (value) =>
      Number.isSafeInteger(Math.round(value * 100)) && Math.round(value * 100) / 100 === value,
    'Original amount must have safe integer cents'
  );
export const expenseRate = z.number().finite().positive();
export const originalShare = z
  .number()
  .finite()
  .min(0)
  .refine(
    (value) =>
      Number.isSafeInteger(Math.round(value * 100)) && Math.round(value * 100) / 100 === value,
    'Original shares must have safe integer cents'
  );

// B1: a separate monetary contract; v1 retains its implicit TWD semantics.
export const ledgerSchema = z
  .object({ baseCurrency: currencyCodeSchema, moneyScale: z.literal(2) })
  .strict();
export type Ledger = z.infer<typeof ledgerSchema>;
export const ledgerFields = { ledger: ledgerSchema };
export const ledgerInputFields = { base_currency: currencyCodeSchema };
export const validBaseRate = (v: {
  base_currency: string;
  currency: string;
  exchange_rate: number;
  original_amount?: number;
  amount?: number;
}) =>
  v.currency !== v.base_currency ||
  (v.exchange_rate === 1 && isPositiveCentAmount(v.original_amount ?? v.amount ?? 0));

export const ledgerCapabilitiesSchema = z
  .object({
    ledgerContractVersion: z.literal(2),
    moneyScale: z.literal(2),
    supportedBaseCurrencies: z.array(currencyCodeSchema),
    nonTwdCreationEnabled: z.boolean(),
  })
  .strict();
