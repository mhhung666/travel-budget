'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Link2, Loader2, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import { useDialog } from '@/hooks/useDialog';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useFriendLink } from '@/hooks/queries/useFriends';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { QueryStatus } from '@/components/common/QueryStatus';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { FriendLinkChange } from '@/types';
import { useFriendFeedback } from './friendFeedback';

function ShareLink({ url, expires }: { url: string; expires: string }) {
  const { t, formatDate } = useFriendFeedback();
  const [revealed, setRevealed] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (!revealed) return;
    const hide = () => {
      if (document.hidden) setRevealed(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [revealed]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }
  useEffect(() => {
    if (copy !== 'copied') return;
    const timeout = setTimeout(() => setCopy('idle'), 2500);
    return () => clearTimeout(timeout);
  }, [copy]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Link2 aria-hidden className="size-4 text-primary" />
          {t('linkTitle')}
        </h3>
        <time dateTime={expires} className="text-xs text-muted-foreground">
          {t('expires', { date: formatDate(expires, true) })}
        </time>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          className="h-auto min-h-11 grow whitespace-normal sm:grow-0"
          onClick={() => void copyLink()}
        >
          {copy === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}
          <span aria-live="polite">{t(copy === 'copied' ? 'copied' : 'copy')}</span>
        </Button>
        <Dialog>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 grow whitespace-normal sm:grow-0"
            >
              <QrCode aria-hidden />
              {t('qr')}
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl">
            <DialogHeader className="pr-6">
              <DialogTitle>{t('qrTitle')}</DialogTitle>
              <DialogDescription>{t('qrHint')}</DialogDescription>
            </DialogHeader>
            <QRCodeSVG
              value={url}
              level="M"
              marginSize={4}
              title={t('qrTitle')}
              role="img"
              size={272}
              className="mx-auto h-auto max-w-full rounded-xl"
            />
            <p className="text-center text-sm text-muted-foreground">
              {t('expires', { date: formatDate(expires, true) })}
            </p>
          </DialogContent>
        </Dialog>
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 grow whitespace-normal sm:grow-0"
          aria-expanded={revealed}
          onClick={() => setRevealed(!revealed)}
        >
          {revealed ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          {t(revealed ? 'hideLink' : 'showLink')}
        </Button>
      </div>
      {revealed && (
        <Input
          type="text"
          readOnly
          dir="ltr"
          onFocus={(event) => event.target.select()}
          autoComplete="off"
          value={url}
          aria-label={t('linkTitle')}
          className="h-11 text-base"
        />
      )}
      {copy === 'failed' && (
        <p role="alert" className="text-sm text-destructive-text">
          {t('copyFailed')}
        </p>
      )}
    </div>
  );
}

export function FriendLinkControls() {
  const common = useTranslations('common');
  const { t, toast, onError } = useFriendFeedback();
  const { query, change } = useFriendLink();
  const dialog = useDialog<FriendLinkChange>();
  const management = useRef<HTMLDetailsElement>(null);
  const online = useOnlineStatus();
  const link = query.data;
  const { refetch } = query;
  useEffect(() => {
    if (!link || !online || query.isError) return;
    const timer = setTimeout(
      () => void refetch(),
      Math.max(1000, Date.parse(link.expires_at) - Date.now() + 1000)
    );
    return () => clearTimeout(timer);
  }, [link, online, query.isError, refetch]);

  if (query.isLoading)
    return (
      <p role="status" className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
        {t('linkTitle')} · {common('loading')}
      </p>
    );
  if (!online || query.isError || link === undefined) return <QueryStatus query={query} />;
  const apply = (input: FriendLinkChange) =>
    change.mutate(input, {
      onSuccess: (next) => toast({ title: t(next ? 'rotated' : 'revoked') }),
      onError,
      onSettled: dialog.closeDialog,
    });
  if (!link)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('revoked')}</p>
        <Button
          type="button"
          variant="outline"
          disabled={change.isPending}
          onClick={() => apply({ action: 'rotate', previous: null })}
        >
          {t('createLink')}
        </Button>
      </div>
    );
  const action = dialog.data?.action ?? 'rotate';
  return (
    <>
      <ShareLink
        key={link.code}
        url={window.location.origin + ROUTES.FRIEND_INVITE + '#' + link.code}
        expires={link.expires_at}
      />
      <details ref={management} className="text-sm">
        <summary className="min-h-11 w-fit cursor-pointer py-3 font-medium text-primary underline-offset-4 hover:underline">
          {t('manageLink')}
        </summary>
        <p className="leading-relaxed text-muted-foreground">{t('linkHint')}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {(['rotate', 'revoke'] as const).map((key) => (
            <Button
              type="button"
              key={key}
              variant="outline"
              disabled={change.isPending}
              className="h-auto whitespace-normal"
              onClick={() => dialog.openDialog({ action: key, previous: link.code })}
            >
              {t(key)}
            </Button>
          ))}
        </div>
      </details>
      <ConfirmDialog
        open={dialog.open}
        title={t(action)}
        message={t('invalidate')}
        cancelText={common('cancel')}
        confirmText={t(action)}
        loading={change.isPending}
        onConfirm={() => {
          if (dialog.data) apply(dialog.data);
        }}
        onCancel={dialog.closeDialog}
        onCloseAutoFocus={(event) => {
          if (!management.current) return;
          event.preventDefault();
          management.current.open = false;
          management.current.querySelector('summary')?.focus({ preventScroll: true });
        }}
      />
    </>
  );
}
