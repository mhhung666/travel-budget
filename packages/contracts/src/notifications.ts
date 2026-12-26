import { z } from 'zod';
import { idSchema, utcTimestampSchema } from './primitives.ts';

export const tripNotificationTypes = [
  'expense_added',
  'payment_recorded',
  'member_joined',
  'expense_comment_added',
] as const;
export const friendNotificationTypes = ['friend_request', 'friend_accepted'] as const;
export const inboxLimit = 30;
const summary = z.object({
  id: idSchema,
  actorName: z.string(),
  read: z.boolean(),
  createdAt: utcTimestampSchema,
});
// Only event summaries. Keep comment bodies, amounts, delivery metadata and URLs out.
export const inboxItemSchema = z.discriminatedUnion('type', [
  summary
    .extend({
      type: z.enum(tripNotificationTypes),
      tripId: idSchema,
      tripName: z.string(),
      description: z.string(),
    })
    .strict(),
  summary.extend({ type: z.enum(friendNotificationTypes), tripId: z.null() }).strict(),
]);
export const unreadCountSchema = z.object({ count: z.int().nonnegative() }).strict();
export const inboxSchema = z
  .object({
    items: z.array(inboxItemSchema).max(inboxLimit),
    unreadCount: z.int().nonnegative(),
  })
  .strict();
export const inboxCommandInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('open'), id: idSchema }).strict(),
  z.object({ action: z.literal('all'), throughId: idSchema }).strict(),
]);
export const inboxResultSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('all') }).strict(),
  z.object({ target: z.literal('friends') }).strict(),
  z.object({ target: z.enum(['expenses', 'settlement', 'trip']), tripId: idSchema }).strict(),
]);
export type InboxItem = z.infer<typeof inboxItemSchema>;
export type Inbox = z.infer<typeof inboxSchema>;
export type InboxCommand = z.infer<typeof inboxCommandInput>;
export type InboxResult = z.infer<typeof inboxResultSchema>;
