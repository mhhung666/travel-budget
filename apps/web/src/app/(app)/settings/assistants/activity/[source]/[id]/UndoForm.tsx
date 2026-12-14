'use client';
import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

export type Feedback = 'changed' | 'incomplete' | 'denied' | 'unknown' | 'restored' | null;
export function UndoForm({
  undo,
}: {
  undo: (state: Feedback, form: FormData) => Promise<Feedback>;
}) {
  const t = useTranslations('assistants.activity');
  const [feedback, submit, pending] = useActionState(undo, null);
  if (feedback === 'restored')
    return (
      <p role="status" className="mt-5 font-medium">
        {t('restored')}
      </p>
    );
  return (
    <form action={submit} className="mt-5 rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">{t('guard')}</p>
      {feedback && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {t(feedback)}
        </p>
      )}
      <Button
        type="submit"
        className="mt-4 min-h-11 w-full"
        disabled={
          pending || feedback === 'changed' || feedback === 'incomplete' || feedback === 'denied'
        }
      >
        {t(pending ? 'restoring' : 'undo')}
      </Button>
    </form>
  );
}
