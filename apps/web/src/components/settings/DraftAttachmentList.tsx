'use client';

import { FileText, Paperclip } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AttachmentPreview } from '@/lib/mcp/attachmentSchemas';

function formatBytes(size: number) {
  if (size >= 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(size / 1024)) + ' KB';
}

export function DraftAttachmentList({
  attachments,
  compact = false,
}: {
  attachments: readonly AttachmentPreview[];
  compact?: boolean;
}) {
  const t = useTranslations('assistants');
  if (!attachments.length) return null;
  return (
    <section
      className={
        compact
          ? 'space-y-2 rounded-lg border bg-background/70 p-2.5 text-xs'
          : 'my-4 space-y-2 rounded-xl border bg-muted/40 p-3 text-sm'
      }
    >
      <div className="flex items-center gap-1.5 font-medium">
        <Paperclip aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span>{t('draftAttachments', { count: attachments.length })}</span>
      </div>
      {!compact && <p className="text-xs text-muted-foreground">{t('draftAttachmentsHint')}</p>}
      <ul className="grid gap-2 sm:grid-cols-2">
        {attachments.map((item) => {
          const isImage = item.contentType.startsWith('image/');
          return (
            <li
              key={item.uploadId}
              className="flex items-center gap-2.5 overflow-hidden rounded-lg border bg-background p-2"
            >
              {isImage ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.url}
                  alt={item.fileName ?? item.contentType}
                  className="size-12 shrink-0 rounded object-cover"
                />
              ) : (
                <div className="flex size-12 shrink-0 items-center justify-center rounded bg-muted">
                  <FileText aria-hidden="true" className="size-5 text-muted-foreground" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{item.fileName ?? item.contentType}</p>
                <p className="text-xs text-muted-foreground">{formatBytes(item.size)}</p>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-primary underline"
                >
                  {t('openAttachment')}
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
