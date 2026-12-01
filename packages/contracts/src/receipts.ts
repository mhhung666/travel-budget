import { z } from 'zod';
import { ledgerFields } from './primitives.ts';

// Private receipt metadata is opt-in; ordinary expense and public DTOs stay attachment-free.
export const receiptAttachmentIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const receiptAttachmentSchema = z.object({
  id: receiptAttachmentIdSchema,
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  size: z
    .number()
    .int()
    .positive()
    .max(8 * 1024 * 1024),
});
export const receiptAttachmentsV2Schema = z.object({
  ...ledgerFields,
  items: z.array(receiptAttachmentSchema).max(10),
});
export const receiptViewV2Schema = receiptAttachmentSchema.extend({
  ...ledgerFields,
  url: z.url().refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  }, 'HTTPS receipt URL required'),
  expiresAt: z.number().int().positive(),
});

// Attachment operations have their own UUID namespace and never alter financial fields.
export const receiptWriteInput = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('add'),
      client_request_id: z.uuid(),
      contentType: receiptAttachmentSchema.shape.contentType,
      size: receiptAttachmentSchema.shape.size,
    })
    .strict(),
  z
    .object({
      action: z.literal('remove'),
      client_request_id: z.uuid(),
      attachmentId: receiptAttachmentIdSchema,
    })
    .strict(),
]);
export const receiptWriteStateSchema = z.object({
  ...ledgerFields,
  clientRequestId: z.uuid(),
  status: z.enum(['not_found', 'pending', 'committed', 'rejected']),
  code: z.string().optional(),
});
export const receiptUploadTicketSchema = receiptWriteStateSchema.extend({
  upload: z
    .object({
      url: receiptViewV2Schema.shape.url,
      expiresAt: z.number().int().positive(),
      contentType: receiptAttachmentSchema.shape.contentType,
    })
    .optional(),
});
export const receiptWriteCommand = z
  .object({ action: z.enum(['upload', 'finish', 'cancel']) })
  .strict();

export type ReceiptWriteInput = z.infer<typeof receiptWriteInput>;
export type ReceiptWriteState = z.infer<typeof receiptWriteStateSchema>;
export type ReceiptUploadTicket = z.infer<typeof receiptUploadTicketSchema>;
export type ReceiptAttachment = z.infer<typeof receiptAttachmentSchema>;
export type ReceiptAttachments = z.infer<typeof receiptAttachmentsV2Schema>;
export type ReceiptView = z.infer<typeof receiptViewV2Schema>;
