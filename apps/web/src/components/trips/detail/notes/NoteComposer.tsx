'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ImagePlus, Loader2, Send } from 'lucide-react';
import type { ExpenseAttachment } from '@/types';
import { createNoteUploadUrl } from '@/actions';
import { uploadAttachmentFiles } from '@/lib/attachmentUpload';
import { NOTE_TEXT_MAX } from '@/lib/validation';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { NoteThumb } from '@/components/trips/detail/ReceiptAttachments';

const ACCEPT_IMAGE = 'image/jpeg,image/png,image/webp';
/** 剩不到這個字數才顯示字數器（上限一萬字，平常顯示只是噪音）。 */
const COUNTER_THRESHOLD = NOTE_TEXT_MAX - 500;

export interface NoteComposerProps {
  tripId: string;
  onSubmit: (text: string, attachments: ExpenseAttachment[]) => Promise<boolean>;
  pending: boolean;
}

/**
 * 隨手記快速輸入框（頁面頂部常駐），排成單一卡片：Textarea 在上、附件縮圖只在有圖時出現、
 * 底部工具列放「加照片」icon + 字數 + 送出。相片入口收成一顆 icon（不再常駐孤兒上傳方塊），
 * 選檔即走與收據相同的上傳流程（壓縮 → presigned PUT → headObject 驗證）。
 * Enter 送出、Shift+Enter 換行；也支援貼上圖片（截圖直接貼）。成功才清空，失敗保留草稿並由呼叫端提示。
 */
export function NoteComposer({ tripId, onSubmit, pending }: NoteComposerProps) {
  const t = useTranslations('notes');
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ExpenseAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const sending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const busy = pending || submitting;
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const { added } = await uploadAttachmentFiles(files, {
        tripId,
        createUploadUrl: createNoteUploadUrl,
      });
      if (added.length > 0) setAttachments((prev) => [...prev, ...added]);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const submit = async () => {
    const text = draft.trim();
    if (!text || uploading || pending || sending.current) return;
    sending.current = true;
    setSubmitting(true);
    try {
      if (await onSubmit(text, attachments)) {
        setDraft('');
        setAttachments([]);
      }
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-lg border bg-card focus-within:ring-1 focus-within:ring-ring">
      <Textarea
        aria-label={t('inputLabel')}
        disabled={busy}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void submit();
          }
        }}
        onPaste={(e) => {
          const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
          if (imgs.length > 0) {
            e.preventDefault();
            void upload(imgs);
          }
        }}
        placeholder={t('placeholder')}
        className="min-h-10 resize-none border-none px-3 pt-3 shadow-none focus-visible:ring-0"
        rows={1}
        maxLength={NOTE_TEXT_MAX}
        enterKeyHint="send"
      />

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pb-1">
          {attachments.map((a) => (
            <NoteThumb
              key={a.key}
              tripId={tripId}
              attachment={a}
              onRemove={
                busy
                  ? undefined
                  : () => setAttachments((prev) => prev.filter((x) => x.key !== a.key))
              }
            />
          ))}
        </div>
      )}

      <div className="flex items-center gap-1 px-2 pb-2 pt-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-11 w-11 text-muted-foreground"
          onClick={() => inputRef.current?.click()}
          disabled={uploading || busy}
          aria-label={t('addImage')}
          title={t('addImage')}
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ImagePlus className="h-4 w-4" />
          )}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_IMAGE}
          multiple
          className="hidden"
          onChange={(e) => void upload(Array.from(e.target.files ?? []))}
        />
        <div className="ml-auto flex items-center gap-2">
          {busy && (
            <span role="status" className="text-sm text-muted-foreground">
              {t('sending')}
            </span>
          )}
          {draft.length >= COUNTER_THRESHOLD && (
            <span
              className={cn(
                'text-xs tabular-nums text-muted-foreground',
                draft.length >= NOTE_TEXT_MAX && 'text-destructive'
              )}
            >
              {draft.length}/{NOTE_TEXT_MAX}
            </span>
          )}
          <Button
            size="icon"
            className="h-11 w-11 shrink-0"
            disabled={!draft.trim() || busy || uploading}
            onClick={submit}
            aria-label={t('send')}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
