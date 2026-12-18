import { z } from 'zod';
import { idSchema, expenseUpdateV2Input, expenseDeleteV2Input } from '@travel-budget/contracts';
import type { ExtraScope } from './access';
import { uploadIdListSchema, type StoredDraftAttachment } from './attachmentSchemas';
import {
  identity,
  expenseActivityLink,
  itineraryDayIdListSchema,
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
// The review form may correct text and date, but never redirect a proposed link.
const basic = z.strictObject(expenseUpdateV2Input.options[0].shape.changes.shape).pick({
  description: true,
  category: true,
  date: true,
});
const basicFields = z.strictObject(basic.shape);
const basicEmptyUpdate = z.strictObject({
  client_request_id: z.string().uuid(),
  expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
  base_currency: z.string().min(1),
  mode: z.literal('basic'),
  changes: z.strictObject({}),
});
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
      .strictObject({
        mode: z.literal('basic'),
        ...basic.shape,
        itineraryDayIds: itineraryDayIdListSchema.optional(),
        itineraryActivity: expenseActivityLink.nullable().optional(),
      })
      .refine((v) => Object.keys(v).length > 1),
    replacement.extend({
      mode: z.literal('split'),
      itineraryActivity: expenseActivityLink.nullable().optional(),
    }),
  ]),
});
export type ExpenseChange =
  | z.infer<typeof expenseDeleteProposal>
  | z.infer<typeof expenseReceiptsProposal>
  | z.infer<typeof expenseUpdateProposal>;
export type LedgerProposal = Proposal | ExpenseChange;
export function proposalActivity(p: LedgerProposal) {
  if ('changes' in p) return p.changes.itineraryActivity;
  return 'payerId' in p ? p.itineraryActivity : undefined;
}
export function expenseScopes(p: LedgerProposal): ExtraScope[] {
  const scopes: ExtraScope[] = [];
  if ('expenseId' in p) {
    scopes.push('changes' in p || 'uploadIds' in p ? 'expenses:edit' : 'expenses:delete');
  }
  if (proposalUploadIds(p).length) scopes.push('expenses:attach');
  if (proposalActivity(p) !== undefined) scopes.push('itinerary:read');
  return scopes;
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
export function proposalItineraryDayIds(p: LedgerProposal): string[] | undefined {
  if ('expenseId' in p) return 'changes' in p ? p.changes.itineraryDayIds : undefined;
  if ('payerId' in p)
    return p.itineraryDayIds ?? (p.itineraryActivity ? [p.itineraryActivity.dayId] : undefined);
  return undefined;
}
export function splitReplacement(p: ExpenseChange) {
  if (!('changes' in p) || p.changes.mode !== 'split') return null;
  const { expenseId: _, changes, ...common } = p;
  // The link is locked separately, including an explicit unlink (not valid on create).
  const { mode: _mode, itineraryActivity: _link, ...fields } = changes;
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
    return {
      ...original,
      changes: {
        mode: 'split',
        ...fields,
        ...(original.changes.itineraryActivity !== undefined
          ? { itineraryActivity: original.changes.itineraryActivity }
          : {}),
      },
    };
  }
  const parsed = basicFields.safeParse(value);
  if (!parsed.success || Object.keys(parsed.data).some((k) => !Object.hasOwn(original.changes, k)))
    return null;
  const editableKeys = (['description', 'date', 'category'] as const).filter((k) =>
    Object.hasOwn(original.changes, k)
  );
  if (editableKeys.some((k) => parsed.data[k] === undefined)) return null;
  const merged = {
    mode: 'basic' as const,
    ...parsed.data,
    ...(original.changes.itineraryActivity !== undefined
      ? { itineraryActivity: original.changes.itineraryActivity }
      : {}),
    ...(original.changes.itineraryDayIds !== undefined
      ? { itineraryDayIds: original.changes.itineraryDayIds }
      : {}),
  };
  if (Object.keys(merged).length <= 1) return null;
  return { ...original, changes: merged };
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
  const { mode, itineraryDayIds, itineraryActivity, ...fields } = p.changes;
  const link = itineraryActivity !== undefined ? { itinerary_activity: itineraryActivity } : {};
  if (mode === 'basic') {
    const input =
      Object.keys(fields).length > 0 || itineraryActivity !== undefined
        ? expenseUpdateV2Input.safeParse({ ...common, mode, changes: { ...fields, ...link } })
        : itineraryDayIds !== undefined
          ? basicEmptyUpdate.safeParse({ ...common, mode, changes: {} })
          : ({ success: false } as const);
    return input.success
      ? {
          ...target,
          operation: 'expense.update' as const,
          input: input.data,
          ...(itineraryDayIds !== undefined ? { itineraryDayIds } : {}),
          preview: {
            expenseId: p.expenseId,
            changes: {
              ...fields,
              ...(itineraryActivity !== undefined ? { itineraryActivity } : {}),
              ...(itineraryDayIds !== undefined ? { itineraryDayIds } : {}),
            },
          },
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
      ...link,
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
        ...(itineraryDayIds !== undefined ? { itineraryDayIds } : {}),
        preview: {
          expenseId: p.expenseId,
          ...allocation.preview,
          ...(itineraryActivity !== undefined ? { itineraryActivity } : {}),
        },
      }
    : null;
}
