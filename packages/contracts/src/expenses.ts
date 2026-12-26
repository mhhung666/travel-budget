import { z } from 'zod';
import {
  MAX_EXPENSE_DESCRIPTION,
  MAX_EXPENSE_MEMBERS,
  centAmount,
  centShare,
  clientRequestIdSchema,
  currencyCodeSchema,
  dateSchema,
  expenseRate,
  idSchema,
  isPositiveCentAmount,
  ledgerFields,
  ledgerInputFields,
  ledgerSchema,
  mutationIdentity,
  noDuplicates,
  originalExpenseAmount,
  originalShare,
  resourceRevisionSchema,
  utcTimestampSchema,
  validBaseRate,
} from './primitives.ts';
import { currencySettingsSchema } from './trips.ts';

export const expenseCategories = [
  'accommodation',
  'transportation',
  'food',
  'shopping',
  'entertainment',
  'tickets',
  'other',
] as const;
export const expenseCategorySchema = z.enum(expenseCategories);

// Editable entry shortcuts. Only the translated description and existing category go on the wire.
type ShortcutList = readonly (readonly [string, (typeof expenseCategories)[number]])[];
export const quickExpenseItems = [
  ['breakfast', 'food'],
  ['lunch', 'food'],
  ['dinner', 'food'],
  ['coffee', 'food'],
  ['taxi', 'transportation'],
  ['ticket', 'tickets'],
] as const satisfies ShortcutList;

export const travelExpenseItems = [
  ['hotel', 'accommodation'],
  ['stay', 'accommodation'],
  ['cityTax', 'accommodation'],
  ['flight', 'transportation'],
  ['subway', 'transportation'],
  ['rail', 'transportation'],
  ['bus', 'transportation'],
  ['rental', 'transportation'],
  ['fuel', 'transportation'],
  ['parking', 'transportation'],
  ['snack', 'food'],
  ['drinks', 'food'],
  ['gift', 'shopping'],
  ['groceries', 'shopping'],
  ['cosmetics', 'shopping'],
  ['tour', 'entertainment'],
  ['spa', 'entertainment'],
  ['experience', 'entertainment'],
  ['pass', 'tickets'],
  ['show', 'tickets'],
  ['insurance', 'other'],
  ['esim', 'other'],
  ['fee', 'other'],
] as const satisfies ShortcutList;

export type ExpenseShortcut =
  (typeof quickExpenseItems)[number] | (typeof travelExpenseItems)[number];

// Member ids are null only when a stored reference no longer resolves to a user.
const memberIdSchema = idSchema.nullable();
// Lists omit private attachments, tags and itinerary links. Only details expose an activity ID.
export const expenseSchema = z.object({
  id: idSchema,
  date: dateSchema,
  description: z.string(),
  category: expenseCategorySchema,
  payerId: memberIdSchema,
  payerName: z.string(),
  payerIsVirtual: z.boolean().optional(),
  amount: z.number(),
  originalAmount: z.number(),
  currency: z.string(),
});
export const expenseDetailSchema = expenseSchema.extend({
  activityId: idSchema.optional(),
  exchangeRate: z.number(),
  splits: z.array(
    z.object({
      userId: memberIdSchema,
      displayName: z.string(),
      shareAmount: z.number(),
      isVirtual: z.boolean().optional(),
    })
  ),
});
export const expensesSchema = z.object({
  items: z.array(expenseSchema),
  nextCursor: z.string().nullable(),
});
export const settlementSchema = z.object({
  status: z.enum(['empty', 'settled', 'outstanding']),
  totalExpenses: z.number(),
  balances: z.array(
    z.object({
      userId: idSchema,
      displayName: z.string(),
      isVirtual: z.boolean().optional(),
      totalPaid: z.number(),
      totalOwed: z.number(),
      balance: z.number(),
    })
  ),
  // Suggestions computed after registered payments; none of them has been paid yet.
  suggestedTransfers: z.array(
    z.object({
      fromId: idSchema,
      fromName: z.string(),
      fromIsVirtual: z.boolean().optional(),
      toId: idSchema,
      toName: z.string(),
      toIsVirtual: z.boolean().optional(),
      amount: z.number(),
    })
  ),
  payments: z.array(
    z.object({
      id: idSchema,
      fromId: memberIdSchema,
      fromName: z.string(),
      fromIsVirtual: z.boolean().optional(),
      toId: memberIdSchema,
      toName: z.string(),
      toIsVirtual: z.boolean().optional(),
      amount: z.number(),
      note: z.string().nullable(),
      createdAt: utcTimestampSchema,
    })
  ),
});

// Members in the order used to place the leftover cents of an equal split (earliest joined first).
export const expenseOptionsSchema = z.object({
  members: z.array(
    z.object({ id: idSchema, displayName: z.string(), isVirtual: z.boolean().optional() })
  ),
  categories: z.array(expenseCategorySchema),
  currencySettings: currencySettingsSchema.nullable().optional(),
  supportedCurrencies: z.array(currencyCodeSchema).optional(),
});
const previewMembers = z
  .array(idSchema)
  .min(1)
  .max(MAX_EXPENSE_MEMBERS)
  .refine(noDuplicates, 'Members must be unique');
// Legacy TWD requests keep their original shape. Currency requests explicitly include both fields.
export const expensePreviewInput = z.union([
  z.object({ amount: centAmount, member_ids: previewMembers }).strict(),
  z
    .object({
      amount: originalExpenseAmount,
      currency: currencyCodeSchema,
      exchange_rate: expenseRate,
      member_ids: previewMembers,
    })
    .strict()
    .refine(
      (v) => v.currency !== 'TWD' || (v.exchange_rate === 1 && isPositiveCentAmount(v.amount)),
      'TWD uses rate 1 and the TWD amount limit'
    ),
]);
// Shares are returned in expense-options member order whatever order the request used.
export const expensePreviewSchema = z
  .object({
    amount: centShare,
    originalAmount: originalExpenseAmount.optional(),
    currency: currencyCodeSchema.optional(),
    exchangeRate: expenseRate.optional(),
    splits: z
      .array(z.object({ userId: idSchema, displayName: z.string(), shareAmount: centShare }))
      .min(1)
      .max(MAX_EXPENSE_MEMBERS),
  })
  .refine(
    (v) =>
      new Set(v.splits.map((s) => s.userId)).size === v.splits.length &&
      v.splits.reduce((sum, s) => sum + Math.round(s.shareAmount * 100), 0) ===
        Math.round(v.amount * 100),
    'Preview shares must equal the TWD total'
  )
  .refine(
    (v) =>
      (v.originalAmount === undefined &&
        v.currency === undefined &&
        v.exchangeRate === undefined) ||
      (v.originalAmount !== undefined && v.currency !== undefined && v.exchangeRate !== undefined),
    'Currency previews echo all original fields'
  );

// Field names mirror the Web expense input; unknown fields (attachments, tags, itinerary days, ...)
// are rejected rather than ignored.
export const expenseCreateInput = z
  .object({
    client_request_id: clientRequestIdSchema,
    payer_id: idSchema,
    original_amount: originalExpenseAmount,
    currency: currencyCodeSchema,
    exchange_rate: expenseRate,
    description: z.string().trim().min(1).max(MAX_EXPENSE_DESCRIPTION),
    category: expenseCategorySchema,
    date: dateSchema,
    splits: z
      .array(z.object({ user_id: idSchema, share_amount: centShare }).strict())
      .min(1)
      .max(MAX_EXPENSE_MEMBERS)
      .refine(
        (splits) => noDuplicates(splits.map((split) => split.user_id)),
        'Members must be unique'
      ),
  })
  .strict()
  .refine(
    (v) =>
      v.currency !== 'TWD' || (v.exchange_rate === 1 && isPositiveCentAmount(v.original_amount)),
    'TWD uses rate 1 and the TWD amount limit'
  );
export const expenseRequestSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_found') }),
  z.object({ status: z.literal('committed'), expense: expenseDetailSchema }),
]);
export type MobileExpense = z.infer<typeof expenseSchema>;
export type MobileExpenseDetail = z.infer<typeof expenseDetailSchema>;
export type MobileSettlement = z.infer<typeof settlementSchema>;
export type MobileExpenseOptions = z.infer<typeof expenseOptionsSchema>;
export type MobileExpensePreviewInput = z.infer<typeof expensePreviewInput>;
export type MobileExpensePreview = z.infer<typeof expensePreviewSchema>;
export type MobileExpenseCreateInput = z.infer<typeof expenseCreateInput>;
export type MobileExpenseRequest = z.infer<typeof expenseRequestSchema>;

// E3: preserve unsupported historical fields; only explicit equal mode changes accounting.
const basicExpenseChanges = z
  .object({
    description: z.string().trim().min(1).max(MAX_EXPENSE_DESCRIPTION).optional(),
    category: expenseCategorySchema.optional(),
    date: dateSchema.optional(),
  })
  .strict();
export const expenseUpdateInput = z.discriminatedUnion('mode', [
  z
    .object({
      ...mutationIdentity,
      mode: z.literal('basic'),
      changes: basicExpenseChanges.refine((v) => Object.keys(v).length > 0, 'No changes'),
    })
    .strict(),
  z
    .object({
      ...mutationIdentity,
      mode: z.literal('equal'),
      changes: basicExpenseChanges
        .extend({
          original_amount: expenseCreateInput.shape.original_amount,
          currency: currencyCodeSchema.optional(),
          exchange_rate: expenseRate.optional(),
          payer_id: idSchema,
          splits: expenseCreateInput.shape.splits,
        })
        .strict()
        .refine(
          (v) => (v.currency === undefined) === (v.exchange_rate === undefined),
          'Currency and rate must be supplied together'
        )
        .refine(
          (v) =>
            (v.currency ?? 'TWD') !== 'TWD' ||
            ((v.exchange_rate ?? 1) === 1 && isPositiveCentAmount(v.original_amount)),
          'TWD uses rate 1 and the TWD amount limit'
        ),
    })
    .strict(),
]);
export const expenseDeleteInput = z.object(mutationIdentity).strict();
export const expenseMutationResultSchema = z
  .object({
    tripId: idSchema,
    expenseId: idSchema,
    revision: resourceRevisionSchema.optional(),
    deleted: z.literal(true).optional(),
  })
  .refine(
    (v) => Boolean(v.revision) !== Boolean(v.deleted),
    'A maintenance result must identify its outcome'
  );
export const expenseEditContextSchema = z.object({
  expense: expenseDetailSchema,
  // The list DTO maps unknown categories to other; an editor must preserve the raw category.
  category: z.string().nullable(),
  options: expenseOptionsSchema,
  revision: resourceRevisionSchema,
  capabilities: z.object({
    basic: z.literal(true),
    equal: z.boolean(),
    // Additive capability: old clients only offer TWD editing through equal.
    recalculate: z.boolean().optional(),
    reason: z.enum(['foreign', 'historical', 'members']).nullable(),
  }),
});
export type ExpenseUpdateInput = z.infer<typeof expenseUpdateInput>;
export type ExpenseDeleteInput = z.infer<typeof expenseDeleteInput>;
export type ExpenseEditContext = z.infer<typeof expenseEditContextSchema>;
export type ExpenseMutationResult = z.infer<typeof expenseMutationResultSchema>;

// E4: record external payments; suggestions are never a hard upper bound.
export const paymentFieldsSchema = z
  .object({
    from_id: idSchema.toLowerCase(),
    to_id: idSchema.toLowerCase(),
    amount: centAmount,
    note: z.string().trim().max(200).default(''),
  })
  .strict()
  .refine((v) => v.from_id !== v.to_id, { message: '付款人與收款人不能相同', path: ['to_id'] });
export const paymentCreateInput = paymentFieldsSchema.safeExtend(mutationIdentity);
export const paymentDeleteInput = z.object(mutationIdentity).strict();
export const paymentMutationResultSchema = z
  .object({
    tripId: idSchema,
    paymentId: idSchema,
    revision: resourceRevisionSchema.optional(),
    deleted: z.literal(true).optional(),
  })
  .refine((v) => Boolean(v.revision) !== Boolean(v.deleted), 'Payment outcome required');
export const paymentContextSchema = z.object({
  members: expenseOptionsSchema.shape.members,
  settlement: settlementSchema,
  settlementRevision: resourceRevisionSchema,
});
export const paymentRevokeContextSchema = z.object({
  payment: settlementSchema.shape.payments.element,
  revision: resourceRevisionSchema,
});
export type PaymentCreateInput = z.infer<typeof paymentCreateInput>;
export type PaymentDeleteInput = z.infer<typeof paymentDeleteInput>;
export type PaymentContext = z.infer<typeof paymentContextSchema>;
export type PaymentRevokeContext = z.infer<typeof paymentRevokeContextSchema>;
export type PaymentMutationResult = z.infer<typeof paymentMutationResultSchema>;

export const budgetMutationResultSchema = z
  .object({ tripId: idSchema, updated: z.literal(true) })
  .strict();

/** G3: JSON numbers only; null means an intentionally blank form field. */
export const expenseSplitModeSchema = z.enum(['equal', 'amount', 'percent', 'shares']);
const splitValues = (value: z.ZodType<number>) =>
  z.array(value.nullable()).min(1).max(MAX_EXPENSE_MEMBERS);
export const expenseSplitInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('equal') }).strict(),
  z.object({ mode: z.literal('amount'), values: splitValues(originalShare) }).strict(),
  z
    .object({
      mode: z.literal('percent'),
      values: splitValues(
        z
          .number()
          .min(0)
          .max(100)
          .refine(
            (value) => Math.round(value * 100) / 100 === value,
            'Percent uses at most two decimals'
          )
      ),
    })
    .strict(),
  z
    .object({
      mode: z.literal('shares'),
      values: splitValues(
        z
          .number()
          .min(0)
          .max(1_000_000)
          .refine(
            (value) => Math.round(value * 10_000) / 10_000 === value,
            'Weights use at most four decimals'
          )
      ),
    })
    .strict(),
]);
export const expensePreviewV2Input = z
  .object({
    ...ledgerInputFields,
    amount: originalExpenseAmount,
    currency: currencyCodeSchema,
    exchange_rate: expenseRate,
    member_ids: previewMembers,
    split: expenseSplitInput
      .optional()
      .describe(
        'Omit for legacy equal preview. values align one-to-one with member_ids: null is blank, numeric 0 is explicit zero. amount uses safe integer cents; percent 0–100 with <=2 decimals; shares 0–1000000 with <=4 decimals. All-zero and unbalanced allocations are rejected. No string coercion.'
      ),
  })
  .strict()
  .refine(
    (v) =>
      !v.split ||
      v.split.mode === 'equal' ||
      (v.split.values.length === v.member_ids.length &&
        v.split.values.some((value) => value === null || value > 0)),
    'Provide one value per member; all-zero allocations are invalid'
  )
  .refine(validBaseRate, 'Base currency uses rate 1 and the ledger amount limit');
const validSplitValues = (v: {
  split?: z.infer<typeof expenseSplitInput>;
  splits: { user_id: string }[];
}) =>
  !v.split ||
  v.split.mode === 'equal' ||
  (v.split.values.length === v.splits.length &&
    v.split.values.some((value) => value === null || value > 0));
export const activityLinkSchema = z.object({ dayId: idSchema, activityId: idSchema }).strict();
export type ActivityLink = z.infer<typeof activityLinkSchema>;

export const expenseCreateV2Input = z
  .object({
    ...expenseCreateInput.shape,
    itinerary_activity: activityLinkSchema.optional(),
    ...ledgerInputFields,
    split: expenseSplitInput.optional(),
  })
  .strict()
  .refine(validBaseRate, 'Base currency uses rate 1 and the ledger amount limit')
  .refine(validSplitValues, 'Provide one value per split; all-zero allocations are invalid');
// Omitted keeps the link. Explicit null clears it without changing any accounting day.
const v2ExpenseChanges = basicExpenseChanges.extend({
  itinerary_activity: activityLinkSchema.nullable().optional(),
});
export const expenseUpdateV2Input = z.discriminatedUnion('mode', [
  expenseUpdateInput.options[0].safeExtend({
    ...ledgerInputFields,
    changes: v2ExpenseChanges.refine((v) => Object.keys(v).length > 0, 'No changes'),
  }),
  z
    .object({
      ...mutationIdentity,
      ...ledgerInputFields,
      mode: z.literal('equal'),
      changes: z
        .object({
          ...v2ExpenseChanges.shape,
          original_amount: originalExpenseAmount,
          currency: currencyCodeSchema,
          exchange_rate: expenseRate,
          payer_id: idSchema,
          splits: expenseCreateInput.shape.splits,
        })
        .strict(),
    })
    .strict()
    .refine(
      (v) => validBaseRate({ ...v.changes, base_currency: v.base_currency }),
      'Invalid base rate'
    ),
  z
    .object({
      ...mutationIdentity,
      ...ledgerInputFields,
      mode: z.literal('split'),
      changes: z
        .object({
          ...v2ExpenseChanges.shape,
          original_amount: originalExpenseAmount,
          currency: currencyCodeSchema,
          exchange_rate: expenseRate,
          payer_id: idSchema,
          splits: expenseCreateInput.shape.splits,
          split: expenseSplitInput,
        })
        .strict()
        .refine(validSplitValues, 'Provide one value per split; all-zero allocations are invalid'),
    })
    .strict()
    .refine(
      (v) => validBaseRate({ ...v.changes, base_currency: v.base_currency }),
      'Invalid base rate'
    ),
]);
export type ExpenseUpdateV2Input = z.infer<typeof expenseUpdateV2Input>;
export const expenseDeleteV2Input = expenseDeleteInput.safeExtend(ledgerInputFields);
export const paymentCreateV2Input = paymentCreateInput.safeExtend(ledgerInputFields);
export const paymentDeleteV2Input = paymentDeleteInput.safeExtend(ledgerInputFields);

// Private, full replacement of the signed-in member's budget. Zero removes a limit.
export const budgetFieldsSchema = z
  .object({
    total: centShare.nullable(),
    categories: z
      .array(z.object({ category: z.enum(expenseCategories), amount: centShare }).strict())
      .max(expenseCategories.length)
      .refine((rows) => noDuplicates(rows.map((r) => r.category)), 'Unique categories required'),
  })
  .strict();
export const budgetV2Input = budgetFieldsSchema
  .extend({
    ...ledgerInputFields,
    client_request_id: clientRequestIdSchema,
    expected_revision: resourceRevisionSchema,
  })
  .strict();
const budgetProgressAmount = z.number().finite().nonnegative();
export const budgetContextV2Schema = z.object({
  ...ledgerFields,
  tripId: idSchema,
  revision: resourceRevisionSchema,
  budget: budgetFieldsSchema.nullable(),
  progress: z.object({
    total: budgetProgressAmount.nullable(),
    totalSpent: budgetProgressAmount,
    remaining: z.number().finite().nullable(),
    hasBudget: z.boolean(),
    categories: z.array(
      z.object({
        category: z.string(),
        budget: budgetProgressAmount.nullable(),
        spent: budgetProgressAmount,
        remaining: z.number().finite().nullable(),
      })
    ),
  }),
});
export const budgetMutationResultV2Schema = budgetMutationResultSchema.extend(ledgerFields);
export type BudgetContext = z.infer<typeof budgetContextV2Schema>;
export type BudgetInput = z.infer<typeof budgetV2Input>;
export type BudgetFields = z.infer<typeof budgetFieldsSchema>;
export type BudgetMutationResult = z.infer<typeof budgetMutationResultV2Schema>;

export const expenseV2Schema = expenseSchema.safeExtend(ledgerFields);
export const expensesV2Schema = expensesSchema.safeExtend({
  ...ledgerFields,
  items: z.array(expenseV2Schema),
});
/** Literal description/payer search; inclusive date-only bounds, all filters AND together. */
export const expenseSearchFiltersSchema = z
  .object({
    keyword: z.string().trim().max(200).default(''),
    category: expenseCategorySchema.optional(),
    payerId: z.union([idSchema, z.literal('missing')]).optional(),
    dateFrom: dateSchema.optional(),
    dateTo: dateSchema.optional(),
  })
  .strict()
  .refine((v) => !v.dateFrom || !v.dateTo || v.dateFrom <= v.dateTo, 'Invalid date range');
export const expenseSearchInputSchema = expenseSearchFiltersSchema.safeExtend({
  cursor: z
    .string()
    .regex(/^[a-f0-9]{64}\.[1-9]\d{0,8}$/)
    .optional(),
});
const searchMemberSchema = z.object({
  userId: idSchema.nullable(),
  displayName: z.string(),
  isVirtual: z.boolean().optional(),
});
const searchMoney = z.number().finite().nonnegative();
export const expenseSearchV2Schema = z
  .object({
    ...ledgerFields,
    filters: expenseSearchFiltersSchema,
    items: z.array(expenseV2Schema).max(20),
    nextCursor: z.string().nullable(),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    payers: z.array(searchMemberSchema),
    summary: z.object({
      count: z.number().int().nonnegative(),
      total: searchMoney,
      mySpent: searchMoney,
      categories: z.array(
        z.object({
          category: expenseCategorySchema,
          count: z.number().int().nonnegative(),
          total: searchMoney,
        })
      ),
      members: z.array(searchMemberSchema.extend({ paid: searchMoney, share: searchMoney })),
    }),
  })
  .refine(
    (v) => v.items.every((e) => e.ledger.baseCurrency === v.ledger.baseCurrency),
    'Mixed ledger'
  );
export type ExpenseSearchFilters = z.infer<typeof expenseSearchFiltersSchema>;
export type ExpenseSearchInput = z.infer<typeof expenseSearchInputSchema>;
export type ExpenseSearchResult = z.infer<typeof expenseSearchV2Schema>;

export const expenseDetailV2Schema = expenseDetailSchema.safeExtend(ledgerFields);
export const settlementV2Schema = settlementSchema.safeExtend(ledgerFields);
export const expenseOptionsV2Schema = expenseOptionsSchema.safeExtend({
  ...ledgerFields,
  // Optional for older backends; this advertises preview, never write support.
  splitPreviewModes: z.array(expenseSplitModeSchema).optional(),
  splitCreateModes: z.array(expenseSplitModeSchema).optional(),
});
export const expensePreviewV2Schema = expensePreviewSchema
  .safeExtend({
    ...ledgerFields,
    originalAmount: originalExpenseAmount,
    currency: currencyCodeSchema,
    exchangeRate: expenseRate,
    splitMode: expenseSplitModeSchema.optional(),
    splits: z
      .array(
        z.object({
          userId: idSchema,
          displayName: z.string(),
          shareAmount: centShare,
          originalShareAmount: originalShare.optional(),
        })
      )
      .min(1)
      .max(MAX_EXPENSE_MEMBERS),
  })
  .refine(
    (v) =>
      v.splitMode === undefined
        ? v.splits.every((s) => s.originalShareAmount === undefined)
        : v.splits.every((s) => s.originalShareAmount !== undefined) &&
          v.splits.reduce((sum, s) => sum + Math.round(s.originalShareAmount! * 100), 0) ===
            Math.round(v.originalAmount * 100),
    'Explicit split previews require original shares summing to the original total'
  );
export const expenseEditContextV2Schema = expenseEditContextSchema.safeExtend({
  ...ledgerFields,
  expense: expenseDetailV2Schema,
  options: expenseOptionsV2Schema,
  capabilities: expenseEditContextSchema.shape.capabilities.extend({
    activityLink: z.literal(true).optional(),
    splitModes: z.array(expenseSplitModeSchema).optional(),
  }),
});
export const paymentContextV2Schema = paymentContextSchema.safeExtend({
  ...ledgerFields,
  settlement: settlementV2Schema,
});
export const paymentRevokeContextV2Schema = paymentRevokeContextSchema.safeExtend(ledgerFields);
export const expenseRequestV2Schema = z.discriminatedUnion('status', [
  expenseRequestSchema.options[0],
  z.object({ status: z.literal('committed'), expense: expenseDetailV2Schema }),
  z.object({
    status: z.literal('rejected'),
    code: z.enum(['LEDGER_CURRENCY_MISMATCH', 'VALIDATION_ERROR']),
    ledger: ledgerSchema,
  }),
]);
