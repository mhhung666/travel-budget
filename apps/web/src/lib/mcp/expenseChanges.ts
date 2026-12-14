import { z } from 'zod';
import { idSchema, expenseUpdateV2Input, expenseDeleteV2Input } from '@travel-budget/contracts';
import type { ExtraScope } from './access';
import { uploadIdListSchema, type StoredDraftAttachment } from './attachmentSchemas';
import {
  identity,
  expenseProposal,
  prepareLedger,
  parseEdit,
  type Participant,
  type Proposal,
} from './ledgerProposal';

export const expenseDeleteProposal = z.strictObject({
  ...identity,
  expenseId: idSchema.toLowerCase(),
});
export const expenseReceiptsProposal = expenseDeleteProposal.extend({
  uploadIds: uploadIdListSchema,
});
const basic = expenseUpdateV2Input.options[0].shape.changes;
const replacement = expenseProposal.omit({
  tripId: true,
  requestId: true,
  baseCurrency: true,
  expectedRevision: true,
  uploadIds: true,
});
export const expenseUpdateProposal = expenseDeleteProposal.extend({
  changes: z.discriminatedUnion('mode', [
    z
      .strictObject({ mode: z.literal('basic'), ...basic.shape })
      .refine((v) => Object.keys(v).length > 1),
    replacement.extend({ mode: z.literal('split') }),
  ]),
});
export type ExpenseChange =
  | z.infer<typeof expenseDeleteProposal>
  | z.infer<typeof expenseReceiptsProposal>
  | z.infer<typeof expenseUpdateProposal>;
export type LedgerProposal = Proposal | ExpenseChange;
export function expenseScopes(p: LedgerProposal): ExtraScope[] {
  if ('expenseId' in p) {
    if ('uploadIds' in p) return ['expenses:edit', 'expenses:attach'];
    return 'changes' in p ? ['expenses:edit'] : ['expenses:delete'];
  }
  if ('payerId' in p && p.uploadIds?.length) return ['expenses:attach'];
  return [];
}
export function expenseScope(p: LedgerProposal) {
  const scopes = expenseScopes(p);
  if (scopes.includes('expenses:delete')) return 'expenses:delete' as const;
  if (scopes.includes('expenses:edit')) return 'expenses:edit' as const;
  return undefined;
}
export function proposalUploadIds(p: LedgerProposal): string[] {
  return 'uploadIds' in p && p.uploadIds?.length ? p.uploadIds : [];
}
export function splitReplacement(p: ExpenseChange) {
  if (!('changes' in p) || p.changes.mode !== 'split') return null;
  const { expenseId: _, changes, ...common } = p;
  const { mode: _mode, ...fields } = changes;
  return { ...common, ...fields };
}

// A review may correct the proposed fields but cannot switch the operation,
// expense, revision, original currency or a basic edit into a recalculation.
export function parseLedgerReview(original: LedgerProposal, value: unknown): LedgerProposal | null {
  if (!('expenseId' in original)) return parseEdit(original, value);
  if (!('changes' in original)) return null;
  const full = splitReplacement(original);
  if (full) {
    const parsed = parseEdit(full, value);
    if (!parsed || !('payerId' in parsed)) return null;
    const {
      tripId: _trip,
      requestId: _key,
      expectedRevision: _revision,
      baseCurrency: _base,
      ...fields
    } = parsed;
    return { ...original, changes: { mode: 'split', ...fields } };
  }
  const parsed = basic.safeParse(value);
  if (!parsed.success || Object.keys(parsed.data).some((k) => !Object.hasOwn(original.changes, k)))
    return null;
  return { ...original, changes: { mode: 'basic', ...parsed.data } };
}

export function prepareProposal(
  p: LedgerProposal,
  members: Participant[],
  operationId: string,
  attachments?: readonly StoredDraftAttachment[]
) {
  if (!('expenseId' in p)) return prepareLedger(p, members, operationId, attachments);
  const common = {
    client_request_id: operationId,
    expected_revision: p.expectedRevision,
    base_currency: p.baseCurrency,
  };
  const target = { kind: 'expenses' as const, expenseId: p.expenseId };
  if ('uploadIds' in p) {
    const resolved = attachments ?? [];
    return {
      ...target,
      operation: 'expense.attach_receipts' as const,
      input: {
        ...common,
        attachments: resolved.map((a) => ({
          key: a.key,
          contentType: a.contentType,
          size: a.size,
        })),
      },
      preview: { expenseId: p.expenseId, attachmentCount: p.uploadIds.length },
    };
  }
  if (!('changes' in p)) {
    const input = expenseDeleteV2Input.safeParse(common);
    return input.success
      ? {
          ...target,
          operation: 'expense.delete' as const,
          input: input.data,
          preview: { expenseId: p.expenseId, delete: true },
        }
      : null;
  }
  const { mode, ...fields } = p.changes;
  if (mode === 'basic') {
    const input = expenseUpdateV2Input.safeParse({ ...common, mode, changes: fields });
    return input.success
      ? {
          ...target,
          operation: 'expense.update' as const,
          input: input.data,
          preview: { expenseId: p.expenseId, changes: fields },
        }
      : null;
  }
  const full = splitReplacement(p);
  const allocation = full && prepareLedger(full, members, operationId);
  if (allocation?.kind !== 'expenses') return null;
  const {
    description,
    category,
    date,
    payer_id,
    original_amount,
    currency,
    exchange_rate,
    splits,
    split,
  } = allocation.input;
  const input = expenseUpdateV2Input.safeParse({
    ...common,
    mode,
    changes: {
      description,
      category,
      date,
      payer_id,
      original_amount,
      currency,
      exchange_rate,
      splits,
      split,
    },
  });
  return input.success
    ? {
        ...target,
        operation: 'expense.update' as const,
        input: input.data,
        preview: { expenseId: p.expenseId, ...allocation.preview },
      }
    : null;
}
