// Shared by the Web form and upload validation. Size is checked again after upload.
export const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;
export const MAX_ITINERARY_BYTES = MAX_RECEIPT_BYTES;
export const MAX_ITINERARY_ATTACHMENTS = 10;
export const RECEIPT_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export const ITINERARY_CONTENT_TYPES = RECEIPT_CONTENT_TYPES;
