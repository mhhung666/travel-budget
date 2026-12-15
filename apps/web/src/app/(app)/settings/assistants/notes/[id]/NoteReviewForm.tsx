'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { MAX_NOTE_TEXT, type NoteProposal } from '@/lib/mcp/noteProposal';

export type ReviewFeedback = 'missingDraft' | 'unknown' | 'note.invalid' | null;

export function NoteReviewForm({
  proposal,
  before,
  decide,
}: {
  proposal: NoteProposal;
  before: { id: string; text: string; pinned: boolean } | null;
  decide: (previous: ReviewFeedback, data: FormData) => Promise<ReviewFeedback>;
}) {
  const t = useTranslations('assistants');
  const [feedback, submit, pending] = useActionState(decide, null);
  const isUpdate = 'noteId' in proposal;

  const [text, setText] = useState(proposal.text ?? '');
  const [pinned, setPinned] = useState(proposal.pinned ?? false);

  if (feedback === 'missingDraft' || feedback === 'unknown')
    return (
      <div className="mt-4 space-y-3">
        <p role="alert">{t(feedback)}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('refresh')}
        </Button>
      </div>
    );

  const serialized = !isUpdate
    ? { text, ...(proposal.pinned !== undefined ? { pinned } : {}) }
    : {
        ...(proposal.text !== undefined ? { text } : {}),
        ...(proposal.pinned !== undefined ? { pinned } : {}),
      };

  return (
    <form action={submit} className="mt-5 space-y-4 text-sm">
      <input name="proposal" type="hidden" value={JSON.stringify(serialized)} />

      {before && (
        <section className="space-y-1.5 rounded-xl bg-muted p-4 text-sm">
          <h2 className="font-semibold">{t('note.before')}</h2>
          <p className="whitespace-pre-wrap break-words text-muted-foreground">{before.text}</p>
          <p className="text-xs text-muted-foreground">
            {t(before.pinned ? 'note.pinnedOn' : 'note.pinnedOff')}
          </p>
        </section>
      )}

      <fieldset disabled={pending} className="min-w-0 space-y-4">
        {(!isUpdate || proposal.text !== undefined) && (
          <label className="block space-y-1">
            <span className="font-medium">{t('note.textLabel')}</span>
            <textarea
              className="min-h-36 w-full rounded-md border bg-background px-3 py-2 text-base"
              required
              maxLength={MAX_NOTE_TEXT}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
        {proposal.pinned !== undefined && (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={pinned}
              onChange={(e) => setPinned(e.target.checked)}
            />
            <span>{t('note.pinnedLabel')}</span>
          </label>
        )}
      </fieldset>

      {feedback && (
        <p role="alert" className="text-destructive">
          {t(feedback)}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="submit"
          variant="outline"
          name="decision"
          value="discard"
          formNoValidate
          disabled={pending}
        >
          {t('discard')}
        </Button>
        <Button type="submit" name="decision" value="apply" disabled={pending}>
          {t(isUpdate ? 'note.applyUpdate' : 'note.applyCreate')}
        </Button>
      </div>
    </form>
  );
}
