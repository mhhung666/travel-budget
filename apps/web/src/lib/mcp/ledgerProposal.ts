import { z } from 'zod';
import {
  activityLinkSchema,
  clientRequestIdSchema,
  currencyCodeSchema,
  idSchema,
  resourceRevisionSchema,
  dateSchema,
  expenseCategorySchema,
  expensePreviewV2Input,
  expenseSplitInput,
  expenseCreateV2Input,
  paymentCreateV2Input,
  MAX_EXPENSE_AMOUNT,
  originalExpenseAmount,
  expenseRate,
} from '@travel-budget/contracts';
import { isSupportedCurrency } from '@/constants/currencies';
import { computeLedgerSplits } from '@/lib/expenseSplit';
import { roundMoney } from '@/lib/money';
import { uploadIdListSchema, type StoredDraftAttachment } from './attachmentSchemas';

export const MAX_EXPENSE_ITINERARY_DAYS = 60;
export const itineraryDayIdListSchema = z
  .array(idSchema.toLowerCase())
  .max(MAX_EXPENSE_ITINERARY_DAYS)
  .refine((ids) => new Set(ids).size === ids.length);
export const expenseActivityLink = activityLinkSchema.extend({
  dayId: idSchema.toLowerCase(),
  activityId: idSchema.toLowerCase(),
});
export const identity = {
  tripId: idSchema.toLowerCase(),
  requestId: clientRequestIdSchema.toLowerCase(),
  baseCurrency: currencyCodeSchema,
  expectedRevision: resourceRevisionSchema,
};
export const expenseProposal = z.strictObject({
  ...identity,
  payerId: idSchema.toLowerCase(),
  description: expenseCreateV2Input.shape.description,
  category: expenseCategorySchema,
  date: dateSchema,
  amount: originalExpenseAmount,
  currency: currencyCodeSchema,
  exchangeRate: expenseRate,
  memberIds: expensePreviewV2Input.shape.member_ids,
  split: expenseSplitInput,
  uploadIds: uploadIdListSchema.optional(),
  itineraryDayIds: itineraryDayIdListSchema.optional(),
  itineraryActivity: expenseActivityLink.optional(),
});
export const repaymentProposal = z
  .strictObject({
    ...identity,
    fromId: idSchema.toLowerCase(),
    toId: idSchema.toLowerCase(),
    amount: paymentCreateV2Input.shape.amount,
    note: z.string().trim().max(200).optional(),
  })
  .refine((p) => p.fromId !== p.toId);
export type Proposal = z.infer<typeof expenseProposal> | z.infer<typeof repaymentProposal>;
export type Participant = { id: string; displayName: string; isVirtual: boolean };
export const ledgerDraftId = z.string().regex(/^[er]_[\w-]{43}$/);
export const ledgerStatusSchema = z.strictObject({
  tripId: idSchema.toLowerCase(),
  draftId: ledgerDraftId,
});

// The same pure preview drives the review and the exact shares sent to the transaction.
export function expensePreview(
  p: Pick<
    z.infer<typeof expenseProposal>,
    'memberIds' | 'amount' | 'baseCurrency' | 'currency' | 'exchangeRate' | 'split' | 'payerId'
  >,
  members: Participant[]
) {
  const ids = p.memberIds.map((id) => id.toLowerCase());
  const parsed = expensePreviewV2Input.safeParse({
    amount: p.amount,
    base_currency: p.baseCurrency,
    currency: p.currency,
    exchange_rate: p.exchangeRate,
    member_ids: ids,
    split: p.split,
  });
  const total = roundMoney(p.amount * p.exchangeRate);
  if (
    !parsed.success ||
    !isSupportedCurrency(p.currency) ||
    total < 0.01 ||
    total > MAX_EXPENSE_AMOUNT ||
    !members.some((m) => m.id === p.payerId)
  )
    return null;
  const values = new Map(
    ids.map((id, i) => [id, p.split.mode === 'equal' ? null : p.split.values[i]])
  );
  const selected = members.filter((m) => values.has(m.id));
  if (selected.length !== ids.length) return null;
  const computed = computeLedgerSplits(
    p.split.mode,
    selected.map((m) => ({
      id: m.id,
      selected: true,
      value: String(values.get(m.id) ?? ''),
    })),
    p.amount,
    p.exchangeRate
  );
  if (!computed.balanced || computed.allocatedLedger !== total) return null;
  return {
    total,
    shares: selected.map((m) => ({
      id: m.id,
      original: computed.original[m.id],
      amount: computed.ledger[m.id],
    })),
  };
}

export function prepareLedger(
  proposal: Proposal,
  members: Participant[],
  operationId: string,
  attachments?: readonly StoredDraftAttachment[]
) {
  const common = { base_currency: proposal.baseCurrency, client_request_id: operationId };
  if ('payerId' in proposal) {
    const preview = expensePreview(proposal, members);
    if (!preview) return null;
    const shares = new Map(preview.shares.map((s) => [s.id, s.amount]));
    const parsed = expenseCreateV2Input.safeParse({
      ...common,
      ...(proposal.itineraryActivity ? { itinerary_activity: proposal.itineraryActivity } : {}),
      payer_id: proposal.payerId,
      original_amount: proposal.amount,
      currency: proposal.currency,
      exchange_rate: proposal.exchangeRate,
      description: proposal.description,
      category: proposal.category,
      date: proposal.date,
      split: proposal.split,
      splits: proposal.memberIds
        .map((s) => s.toLowerCase())
        .map((id) => ({ user_id: id, share_amount: shares.get(id) })),
    });
    if (!parsed.success) return null;
    const attachmentInput = attachments?.length
      ? attachments.map((a) => ({ key: a.key, content_type: a.contentType, size: a.size }))
      : undefined;
    // As on Web, a new activity-linked expense defaults to that day. An explicit [] overrides it.
    const itineraryDayInput =
      proposal.itineraryDayIds ??
      (proposal.itineraryActivity ? [proposal.itineraryActivity.dayId] : undefined);
    return {
      kind: 'expenses' as const,
      input: {
        ...parsed.data,
        ...(attachmentInput ? { attachments: attachmentInput } : {}),
        ...(itineraryDayInput ? { itinerary_day_ids: itineraryDayInput } : {}),
      },
      preview: {
        ...preview,
        ...(proposal.uploadIds?.length ? { attachmentCount: proposal.uploadIds.length } : {}),
        ...(itineraryDayInput ? { itineraryDayIds: itineraryDayInput } : {}),
        ...(proposal.itineraryActivity ? { itineraryActivity: proposal.itineraryActivity } : {}),
      },
    };
  }
  if (![proposal.fromId, proposal.toId].every((id) => members.some((m) => m.id === id)))
    return null;
  const parsed = paymentCreateV2Input.safeParse({
    ...common,
    expected_revision: proposal.expectedRevision,
    from_id: proposal.fromId,
    to_id: proposal.toId,
    amount: proposal.amount,
    note: proposal.note,
  });
  return parsed.success
    ? { kind: 'repayment' as const, input: parsed.data, preview: { total: proposal.amount } }
    : null;
}

// Form edits may not switch trip, operation, revision or ledger.
export function parseEdit(original: Proposal, input: unknown) {
  if (!input || typeof input !== 'object') return null;
  if ('payerId' in original && (!('currency' in input) || input.currency !== original.currency))
    return null;
  // Omission is locked too: a split review cannot turn "keep links" into "unlink all".
  if ('payerId' in original && original.itineraryDayIds === undefined && 'itineraryDayIds' in input)
    return null;
  if ('payerId' in original && 'itineraryActivity' in input && !original.itineraryActivity)
    return null;
  const schema = 'payerId' in original ? expenseProposal : repaymentProposal;
  const parsed = schema.safeParse({
    ...input,
    tripId: original.tripId,
    requestId: original.requestId,
    baseCurrency: original.baseCurrency,
    expectedRevision: original.expectedRevision,
    ...('payerId' in original && original.uploadIds ? { uploadIds: original.uploadIds } : {}),
    ...('payerId' in original && original.itineraryActivity
      ? { itineraryActivity: original.itineraryActivity }
      : {}),
    ...('payerId' in original && original.itineraryDayIds !== undefined
      ? { itineraryDayIds: original.itineraryDayIds }
      : {}),
  });
  return parsed.success ? parsed.data : null;
}
