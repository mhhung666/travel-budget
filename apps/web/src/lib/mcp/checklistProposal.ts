import { z } from 'zod';
import { clientRequestIdSchema, idSchema, resourceRevisionSchema } from '@travel-budget/contracts';

export const MAX_CHECKLISTS_PER_TRIP = 50;
export const MAX_CHECKLIST_ITEMS = 100;
export const MAX_CHECKLIST_TITLE = 100;
export const MAX_CHECKLIST_ITEM_TEXT = 200;

export const checklistKindSchema = z.enum(['todo', 'packing', 'shopping']);
export type ChecklistKind = z.infer<typeof checklistKindSchema>;

const identity = {
  tripId: idSchema.toLowerCase(),
  requestId: clientRequestIdSchema.toLowerCase(),
  expectedRevision: resourceRevisionSchema,
};

export const checklistCreateProposal = z.strictObject({
  ...identity,
  title: z.string().trim().min(1).max(MAX_CHECKLIST_TITLE),
  kind: checklistKindSchema.default('todo'),
  items: z
    .array(z.string().trim().min(1).max(MAX_CHECKLIST_ITEM_TEXT))
    .max(MAX_CHECKLIST_ITEMS)
    .default([]),
});

export const checklistAddItemSchema = z.strictObject({
  text: z.string().trim().min(1).max(MAX_CHECKLIST_ITEM_TEXT),
  assigneeId: idSchema.toLowerCase().nullable().optional(),
});

export const checklistUpdateItemSchema = z
  .strictObject({
    itemId: idSchema.toLowerCase(),
    text: z.string().trim().min(1).max(MAX_CHECKLIST_ITEM_TEXT).optional(),
    done: z.boolean().optional(),
    assigneeId: idSchema.toLowerCase().nullable().optional(),
  })
  .refine((i) => i.text !== undefined || i.done !== undefined || i.assigneeId !== undefined);

export const checklistUpdateProposal = z
  .strictObject({
    ...identity,
    checklistId: idSchema.toLowerCase(),
    title: z.string().trim().min(1).max(MAX_CHECKLIST_TITLE).optional(),
    addItems: z.array(checklistAddItemSchema).min(1).max(50).optional(),
    updateItems: z
      .array(checklistUpdateItemSchema)
      .min(1)
      .max(MAX_CHECKLIST_ITEMS)
      .refine((list) => new Set(list.map((i) => i.itemId)).size === list.length)
      .optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined || (v.addItems?.length ?? 0) > 0 || (v.updateItems?.length ?? 0) > 0
  );

export type ChecklistCreateProposal = z.infer<typeof checklistCreateProposal>;
export type ChecklistUpdateProposal = z.infer<typeof checklistUpdateProposal>;
export type ChecklistProposal = ChecklistCreateProposal | ChecklistUpdateProposal;

// Show the same identities during confirmation and in the final audit.
export function assigneeChange(
  previous: { assigneeId: string | null; assigneeName: string | null } | undefined,
  nextId: string | null,
  names: Record<string, string>
) {
  const oldId = previous?.assigneeId;
  const before = oldId ? previous?.assigneeName || oldId.slice(-6) : null;
  const after = nextId ? names[nextId] || nextId.slice(-6) : null;
  if (!oldId || !nextId || oldId === nextId || before !== after) return { before, after };
  let length = 6;
  while (oldId.slice(-length) === nextId.slice(-length)) length++;
  return {
    before: before + ' · ' + oldId.slice(-length),
    after: after + ' · ' + nextId.slice(-length),
  };
}

export const checklistDraftId = z.string().regex(/^c_[\w-]{43}$/);
export const checklistStatusSchema = z.strictObject({
  tripId: idSchema.toLowerCase(),
  draftId: checklistDraftId,
});

const createReviewInput = z.strictObject({
  title: z.string().trim().min(1).max(MAX_CHECKLIST_TITLE),
  items: z.array(z.string().trim().min(1).max(MAX_CHECKLIST_ITEM_TEXT)).max(MAX_CHECKLIST_ITEMS),
});

const updateReviewInput = z.strictObject({
  title: z.string().trim().min(1).max(MAX_CHECKLIST_TITLE).optional(),
  addItems: z.array(z.string().trim().min(1).max(MAX_CHECKLIST_ITEM_TEXT)).optional(),
  updateItems: z
    .array(
      z.strictObject({
        itemId: idSchema.toLowerCase(),
        text: z.string().trim().min(1).max(MAX_CHECKLIST_ITEM_TEXT),
      })
    )
    .optional(),
});

// Reviews may adjust title or item texts while locking trip, target list/items, kind, done flags, and assignees.
export function parseChecklistReview(
  original: ChecklistProposal,
  raw: unknown
): ChecklistProposal | null {
  if (!('checklistId' in original)) {
    const parsed = createReviewInput.safeParse(raw);
    if (!parsed.success) return null;
    return {
      ...original,
      title: parsed.data.title,
      items: parsed.data.items,
    };
  }
  const parsed = updateReviewInput.safeParse(raw);
  if (!parsed.success) return null;
  if ((original.title !== undefined) !== (parsed.data.title !== undefined)) return null;
  const origAdd = original.addItems ?? [];
  const nextAdd = parsed.data.addItems ?? [];
  if (origAdd.length !== nextAdd.length) return null;

  const origEditableItems = (original.updateItems ?? []).filter((u) => u.text !== undefined);
  const nextUpdate = parsed.data.updateItems ?? [];
  if (origEditableItems.length !== nextUpdate.length) return null;

  const textById = new Map<string, string>();
  for (let i = 0; i < origEditableItems.length; i++) {
    if (origEditableItems[i].itemId !== nextUpdate[i].itemId) return null;
    textById.set(nextUpdate[i].itemId, nextUpdate[i].text);
  }

  return {
    ...original,
    ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
    ...(original.addItems
      ? { addItems: original.addItems.map((item, i) => ({ ...item, text: nextAdd[i] })) }
      : {}),
    ...(original.updateItems
      ? {
          updateItems: original.updateItems.map((item) =>
            item.text !== undefined ? { ...item, text: textById.get(item.itemId)! } : item
          ),
        }
      : {}),
  };
}
