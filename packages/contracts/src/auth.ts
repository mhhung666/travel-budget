import { z } from 'zod';
import {
  clientRequestIdSchema,
  currencyCodeSchema,
  idSchema,
  utcTimestampSchema,
} from './primitives.ts';

export const loginInput = z
  .object({ username: z.string().min(1).max(200), password: z.string().min(1).max(1024) })
  .strict();

// UTF-8 length without relying on a native TextEncoder implementation.
export function passwordBytes(value: string): number {
  return Array.from(value).reduce((size, char) => {
    const code = char.codePointAt(0)!;
    return size + (code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4);
  }, 0);
}

// Only newly chosen passwords use this policy. Keep existing credentials byte-for-byte.
export const NEW_PASSWORD_MIN_LENGTH = 12;
export const newPasswordSchema = z
  .string()
  .min(NEW_PASSWORD_MIN_LENGTH)
  .max(72)
  // JS string length counts surrogate pairs twice. Count code points for the
  // minimum and encoded bytes for bcrypt, without normalizing or trimming.
  .refine(
    (s) =>
      s.length <= 72 && Array.from(s).length >= NEW_PASSWORD_MIN_LENGTH && passwordBytes(s) <= 72
  );
export const passwordChangeInput = z
  .object({
    current_password: z.string().min(1).max(1024),
    new_password: newPasswordSchema,
  })
  .strict();
export const passwordChangeResultSchema = z
  .object({ changed: z.literal(true), reauthenticate: z.literal(true) })
  .strict();
export type PasswordChangeInput = z.infer<typeof passwordChangeInput>;

const accountEmail = z.string().trim().toLowerCase().email().max(254);
export const emailChangeRequestInput = z
  .object({
    new_email: accountEmail,
    locale: z.enum(['zh', 'zh-CN', 'en', 'jp']).optional(),
  })
  .strict();
export const emailChangeConfirmInput = z
  .object({
    new_email: accountEmail,
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();
export const emailChangeCancelInput = z.object({}).strict();
export const emailChangeSentSchema = z
  .object({ sent: z.literal(true), newEmail: accountEmail })
  .strict();
export const emailChangeResultSchema = z
  .object({ changed: z.literal(true), email: accountEmail })
  .strict();
export const emailChangeCancelledSchema = z.object({ cancelled: z.literal(true) }).strict();

export const registerInput = z
  .object({
    username: z.string().trim().min(3).max(200),
    display_name: z.string().trim().min(1).max(100),
    email: accountEmail,
    password: newPasswordSchema,
  })
  .strict();
export const passwordResetRequestInput = z
  .object({
    email: accountEmail,
    locale: z.enum(['zh', 'zh-CN', 'en', 'jp']).optional(),
  })
  .strict();
export const passwordResetInput = z
  .object({
    email: accountEmail,
    code: z.string().regex(/^\d{6}$/),
    new_password: newPasswordSchema,
  })
  .strict();
export const passwordResetAcceptedSchema = z.object({ accepted: z.literal(true) }).strict();
export const passwordResetResultSchema = z.object({ reset: z.literal(true) }).strict();
export type RegisterInput = z.infer<typeof registerInput>;
export type PasswordResetRequestInput = z.infer<typeof passwordResetRequestInput>;
export type PasswordResetInput = z.infer<typeof passwordResetInput>;

export const refreshInput = z.object({ refreshToken: z.string().min(1).max(2048) }).strict();
export const userSchema = z.object({ id: idSchema, username: z.string(), displayName: z.string() });
export type MobileUser = z.infer<typeof userSchema>;
// Private, self-only profile. Keep auth/member DTOs unchanged for installed clients.
export const displayNameInputSchema = z.string().trim().min(1).max(100);
export const accountProfileInput = z.object({ displayName: displayNameInputSchema }).strict();
export const accountProfileSchema = userSchema.extend({ email: z.string() }).strict();
export type AccountProfile = z.infer<typeof accountProfileSchema>;

// Separate from identity/profile, so installed clients keep their strict response shapes.
export const currencyPreferenceSchema = z
  .object({ preferredCurrency: currencyCodeSchema })
  .strict();
export type CurrencyPreference = z.infer<typeof currencyPreferenceSchema>;

export const notificationLocaleSchema = z.enum(['zh', 'zh-CN', 'en', 'jp']);
export const notificationPreferencesSchema = z
  .object({
    notifyByEmail: z.boolean(),
    locale: notificationLocaleSchema,
  })
  .strict();
export const notificationPreferencesInput = notificationPreferencesSchema
  .partial()
  .strict()
  .refine((value) => value.notifyByEmail !== undefined || value.locale !== undefined);
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesInput>;

export const friendItemSchema = z
  .object({
    id: idSchema,
    status: z.enum(['pending', 'accepted']),
    requestedByMe: z.boolean(),
    user: userSchema.extend({ avatarUrl: z.string().nullable() }).strict(),
    createdAt: utcTimestampSchema,
  })
  .strict();
export const friendsSchema = z
  .object({
    friends: z.array(friendItemSchema),
    incoming: z.array(friendItemSchema),
    outgoing: z.array(friendItemSchema),
  })
  .strict();
export const friendInviteInput = z.object({ target_user_id: idSchema }).strict();
export const friendCommandInput = z
  .object({ action: z.enum(['accept', 'decline', 'withdraw', 'remove']) })
  .strict();
export const friendMutationSchema = z
  .object({ status: z.enum(['pending', 'accepted', 'deleted']) })
  .strict();
export type FriendItem = z.infer<typeof friendItemSchema>;
export type Friends = z.infer<typeof friendsSchema>;
export type FriendCommand = z.infer<typeof friendCommandInput>['action'];

export const logoutResultSchema = z.object({ loggedOut: z.literal(true) });
export const sessionSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: userSchema,
});

// Self-only public avatar; kept separate from auth and private email DTOs.
export const MAX_AVATAR_UPLOAD_BYTES = 4 * 1024 * 1024;
export const avatarContextSchema = z
  .object({
    avatarUrl: z.url().nullable(),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const avatarWriteInput = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('replace'),
      client_request_id: clientRequestIdSchema.toLowerCase(),
      expectedRevision: avatarContextSchema.shape.revision,
      contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      size: z.number().int().positive().max(MAX_AVATAR_UPLOAD_BYTES),
    })
    .strict(),
  z
    .object({
      action: z.literal('remove'),
      client_request_id: clientRequestIdSchema.toLowerCase(),
      expectedRevision: avatarContextSchema.shape.revision,
    })
    .strict(),
]);
export const avatarWriteStateSchema = z
  .object({
    clientRequestId: clientRequestIdSchema,
    status: z.enum(['not_found', 'pending', 'committed', 'rejected']),
    code: z.enum(['RESOURCE_CHANGED', 'CANCELLED', 'EXPIRED', 'VALIDATION_ERROR']).optional(),
    avatar: avatarContextSchema.optional(),
  })
  .strict();
export const avatarUploadTicketSchema = avatarWriteStateSchema
  .extend({
    upload: z
      .object({
        url: z.url(),
        contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
        expiresAt: z.number().int().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();
export const avatarWriteCommandInput = z
  .object({ action: z.enum(['upload', 'finish', 'cancel']) })
  .strict();
export type AvatarContext = z.infer<typeof avatarContextSchema>;
export type AvatarWriteInput = z.infer<typeof avatarWriteInput>;
export type AvatarWriteState = z.infer<typeof avatarWriteStateSchema>;
