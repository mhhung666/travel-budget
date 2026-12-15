import { z } from 'zod';
import { clientRequestIdSchema, idSchema, resourceRevisionSchema } from '@travel-budget/contracts';

export const MAX_NOTES_PER_TRIP = 200;
export const MAX_NOTE_TEXT = 10000;

const identity = {
  tripId: idSchema.toLowerCase(),
  requestId: clientRequestIdSchema.toLowerCase(),
  expectedRevision: resourceRevisionSchema,
};

export const noteCreateProposal = z.strictObject({
  ...identity,
  text: z.string().trim().min(1).max(MAX_NOTE_TEXT),
  pinned: z.boolean().optional(),
});

export const noteUpdateProposal = z
  .strictObject({
    ...identity,
    noteId: idSchema.toLowerCase(),
    text: z.string().trim().min(1).max(MAX_NOTE_TEXT).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((v) => v.text !== undefined || v.pinned !== undefined);

export type NoteCreateProposal = z.infer<typeof noteCreateProposal>;
export type NoteUpdateProposal = z.infer<typeof noteUpdateProposal>;
export type NoteProposal = NoteCreateProposal | NoteUpdateProposal;

export const noteDraftId = z.string().regex(/^n_[\w-]{43}$/);
export const noteStatusSchema = z.strictObject({
  tripId: idSchema.toLowerCase(),
  draftId: noteDraftId,
});

const createReviewInput = z.strictObject({
  text: z.string().trim().min(1).max(MAX_NOTE_TEXT),
  pinned: z.boolean().optional(),
});

const updateReviewInput = z.strictObject({
  text: z.string().trim().min(1).max(MAX_NOTE_TEXT).optional(),
  pinned: z.boolean().optional(),
});

// Reviews may edit text/pinned while locking trip, target note, requestId, and revision.
// For updates, only fields proposed by the assistant may be submitted.
export function parseNoteReview(original: NoteProposal, raw: unknown): NoteProposal | null {
  if (!('noteId' in original)) {
    const parsed = createReviewInput.safeParse(raw);
    if (!parsed.success) return null;
    if ((original.pinned !== undefined) !== (parsed.data.pinned !== undefined)) return null;
    return {
      ...original,
      text: parsed.data.text,
      ...(parsed.data.pinned !== undefined ? { pinned: parsed.data.pinned } : {}),
    };
  }
  const parsed = updateReviewInput.safeParse(raw);
  if (!parsed.success) return null;
  if ((original.text !== undefined) !== (parsed.data.text !== undefined)) return null;
  if ((original.pinned !== undefined) !== (parsed.data.pinned !== undefined)) return null;
  if (parsed.data.text === undefined && parsed.data.pinned === undefined) return null;
  return {
    ...original,
    ...(parsed.data.text !== undefined ? { text: parsed.data.text } : {}),
    ...(parsed.data.pinned !== undefined ? { pinned: parsed.data.pinned } : {}),
  };
}
