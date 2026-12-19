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
  action,
}: {
  attachments: readonly AttachmentPreview[];
  compact?: boolean;
  action?: 'remove' | 'add';
}) {
  const t = useTranslations('assistants');
  if (!attachments.length) return null;
  return (
    <section
      className={
        compact
          ? 'min-w-0 space-y-2 rounded-lg border bg-background/70 p-2.5 text-xs'
          : 'my-4 space-y-2 rounded-xl border bg-muted/40 p-3 text-sm'
      }
    >
      <div
        className={
          'flex items-center gap-1.5 font-medium ' +
          (action === 'remove' ? 'text-destructive-text' : 'text-primary')
        }
      >
        <Paperclip aria-hidden="true" className="size-4 shrink-0" />
        <span>
          {t(
            action === 'remove'
              ? 'removingTickets'
              : action === 'add'
                ? 'addingTickets'
                : 'draftAttachments',
            { count: attachments.length }
          )}
        </span>
      </div>
      {!compact && <p className="text-xs text-muted-foreground">{t('draftAttachmentsHint')}</p>}
      <ul className={attachments.length > 1 ? 'grid gap-2 sm:grid-cols-2' : 'grid gap-2'}>
        {attachments.map((item) => {
          const isImage = item.contentType.startsWith('image/');
          return (
            <li
              key={item.uploadId}
              className="relative flex min-w-0 items-center gap-2.5 overflow-hidden rounded-lg border bg-background p-2 focus-within:ring-2 focus-within:ring-primary"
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
                  aria-label={
                    action
                      ? [t('openAttachment'), item.fileName ?? item.contentType].join(' · ')
                      : undefined
                  }
                  className="text-xs font-medium text-primary underline after:absolute after:inset-0"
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
