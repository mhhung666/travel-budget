'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MailCheck } from 'lucide-react';
import { reviewEmailChange } from '@/actions/auth.actions';
import { Button } from '@/components/ui/button';

type Review =
  | { status: 'loading' | 'invalid' | 'unknown' | 'cancelled' }
  | { status: 'pending' | 'approved'; email: string };

export default function EmailChangeReviewPage() {
  const t = useTranslations('settings.emailReview');
  const token = useRef('');
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<Review>({ status: 'loading' });

  async function decide(action: 'preview' | 'approve' | 'cancel') {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      if (!token.current) {
        setReview({ status: 'invalid' });
        return;
      }
      const result = await reviewEmailChange(token.current, action);
      if (result.success) setReview(result.data);
      else setReview({ status: result.code === 'INTERNAL_ERROR' ? 'unknown' : 'invalid' });
    } catch {
      // A lost response can hide a successful decision. Only offer a read.
      setReview({ status: 'unknown' });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    // Keep the capability out of subsequent URLs, cookies and persistent storage.
    if (token.current) return;
    token.current = window.location.hash.slice(1);
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void decide('preview');
  }, []);

  const status = review.status;
  return (
    <main className="mx-auto flex min-h-svh max-w-lg items-center px-4 py-8">
      <div className="w-full space-y-4 rounded-2xl border bg-card p-[min(6vw,2rem)] text-card-foreground shadow-sm [overflow-wrap:anywhere]">
        <MailCheck aria-hidden className="size-8 text-primary" />
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        {'email' in review && (
          <p className="font-medium" dir="ltr">
            {review.email}
          </p>
        )}
        <p role="status">{t(status)}</p>
        <div className="grid gap-2 [&_button]:h-auto [&_button]:whitespace-normal">
          {status === 'pending' && (
            <Button disabled={saving} onClick={() => void decide('approve')}>
              {t('approve')}
            </Button>
          )}
          {(status === 'pending' || status === 'approved') && (
            <Button variant="outline" disabled={saving} onClick={() => void decide('cancel')}>
              {t('cancel')}
            </Button>
          )}
          {status === 'unknown' && (
            <Button disabled={saving} onClick={() => void decide('preview')}>
              {t('check')}
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
