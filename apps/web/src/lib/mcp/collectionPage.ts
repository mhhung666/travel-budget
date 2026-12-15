import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { idSchema } from '@travel-budget/contracts';
import { hash } from './oauth/config';

export const MAX_TOOL_RESULT_BYTES = 256 * 1024;
export const collectionListSchema = z.strictObject({
  tripId: idSchema,
  cursor: z
    .string()
    .regex(/^[1-9]\d{0,8}\.[\w-]{43}$/)
    .optional(),
});

// Page only the authorized read response. Proposals and writes still use the full
// collection revision. A checklist stays intact, including all of its item IDs.
export function collectionPage<K extends 'checklists' | 'notes', T extends Record<K, unknown[]>>(
  key: K,
  data: T,
  actorId: string,
  secret: string,
  cursor?: string
): (T & { nextCursor: string | null }) | { error: 'RESOURCE_CHANGED' | 'RESULT_TOO_LARGE' } {
  const rows = data[key];
  // A text-only edit may leave the collection's creation revision unchanged.
  const snapshot = hash(JSON.stringify([actorId, data]));
  const cursorAt = (offset: number) =>
    offset +
    '.' +
    createHmac('sha256', secret)
      .update(snapshot + '.' + offset)
      .digest('base64url');
  const start = cursor ? Number(cursor.split('.')[0]) : 0;
  if (cursor && (start >= rows.length || cursor !== cursorAt(start)))
    return { error: 'RESOURCE_CHANGED' } as const;

  // Reserve room for the largest possible cursor and count UTF-8 JSON bytes, including commas.
  const envelope = { ...data, [key]: [], nextCursor: cursorAt(rows.length) };
  let bytes = Buffer.byteLength(JSON.stringify(envelope));
  let end = start;
  while (end < rows.length && end - start < 20) {
    bytes += Buffer.byteLength(JSON.stringify(rows[end])) + (end === start ? 0 : 1);
    if (bytes > MAX_TOOL_RESULT_BYTES) break;
    end++;
  }
  if (start === end && start < rows.length) return { error: 'RESULT_TOO_LARGE' } as const;
  return {
    ...data,
    [key]: rows.slice(start, end),
    nextCursor: end < rows.length ? cursorAt(end) : null,
  };
}
