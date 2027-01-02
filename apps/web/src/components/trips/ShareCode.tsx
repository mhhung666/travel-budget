'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Share2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { useToast } from '@/hooks/use-toast';
import { trackProductEvent } from '@/lib/productEvents';

export interface ShareCodeProps {
  hashCode: string;
  inviteBy?: string;
  title?: string;
  description?: string;
}

const subscribe = () => () => {};

export function ShareCode({ hashCode, inviteBy, title, description }: ShareCodeProps) {
  const t = useTranslations('trip');
  const common = useTranslations('common');
  const { toast } = useToast();
  const [error, setError] = useState<'inviteCopyFailed' | 'inviteShareFailed' | null>(null);
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => ''
  );
  const shareUrl = origin + ROUTES.JOIN(hashCode, inviteBy);
  const heading = title ?? t('share');

  const handleCopy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(shareUrl);
      trackProductEvent('activation_step', { step: 'invite_shared' });
      toast({ description: common('copied') });
    } catch {
      setError('inviteCopyFailed');
    }
  };

  const handleShare = async () => {
    setError(null);
    try {
      await navigator.share({ title: heading, url: shareUrl });
      trackProductEvent('activation_step', { step: 'invite_shared' });
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError')
        return;
      setError('inviteShareFailed');
    }
  };

  return (
    <Card className="min-w-0 border-info/30 bg-info/5">
      <CardContent className="space-y-3 p-4 [overflow-wrap:anywhere]">
        <h4 className="font-semibold text-foreground">{heading}</h4>
        <p className="text-sm text-muted-foreground">{description ?? t('shareHint')}</p>
        <p className="select-all rounded-md border bg-background p-3 font-mono text-sm" dir="ltr">
          {shareUrl}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleCopy}
            className="h-auto min-h-11 max-w-full grow whitespace-normal"
          >
            <Copy aria-hidden />
            {t('copyInviteLink')}
          </Button>
          {origin && typeof navigator.share === 'function' && (
            <Button
              type="button"
              variant="outline"
              onClick={handleShare}
              className="h-auto min-h-11 max-w-full grow whitespace-normal"
            >
              <Share2 aria-hidden />
              {common('shareLink')}
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {t(error)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
