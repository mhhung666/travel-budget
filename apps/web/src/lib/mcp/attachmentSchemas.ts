import { z } from 'zod';
import { clientRequestIdSchema, idSchema } from '@travel-budget/contracts';

export const MAX_ATTACHMENTS_PER_ITEM = 10;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const ATTACHMENT_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export const attachmentUploadId = z.string().regex(/^u_[\w-]{43}$/);
export const attachmentTargetSchema = z.enum(['receipt', 'itinerary']);
export const attachmentContentTypeSchema = z.enum(ATTACHMENT_CONTENT_TYPES);
export const uploadIdListSchema = z
  .array(attachmentUploadId)
  .min(1)
  .max(MAX_ATTACHMENTS_PER_ITEM)
  .refine((ids) => new Set(ids).size === ids.length);

export const prepareUploadSchema = z.strictObject({
  tripId: idSchema.toLowerCase(),
  requestId: clientRequestIdSchema.toLowerCase(),
  target: attachmentTargetSchema,
  contentType: attachmentContentTypeSchema,
  size: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((value) => !/[\r\n\0]/.test(value))
    .optional(),
});

export type AttachmentTarget = z.infer<typeof attachmentTargetSchema>;
export type StoredDraftAttachment = {
  uploadId: string;
  key: string;
  contentType: (typeof ATTACHMENT_CONTENT_TYPES)[number];
  size: number;
  fileName?: string;
};
export type AttachmentPreview = {
  uploadId: string;
  contentType: string;
  size: number;
  fileName?: string;
  url: string;
};

// ChatGPT scans the descriptor for all four string properties on this top-level file input.
// Only the URL and ID are guaranteed. The connector supplies them, never the end user.
export const importAttachmentSchema = prepareUploadSchema
  .pick({ tripId: true, requestId: true, target: true })
  .extend({
    file: z.strictObject({
      download_url: z.string().min(1).max(8192),
      file_id: z.string().min(1).max(512).regex(/^\S+$/),
      mime_type: z.string().min(1).max(128).optional(),
      file_name: prepareUploadSchema.shape.fileName,
    }),
  });
