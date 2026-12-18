'use client';

import { lazy, Suspense, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Share2, Copy, Loader2, Link2Off, RefreshCw } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  previewFootprints,
  publishFootprints,
  unpublishFootprints,
  type FootprintLink,
} from '@/actions';
import type { PublicFootprints } from '@/lib/publicFootprints';
import { localDateKey } from '@/lib/tripStatus';
import { ROUTES } from '@/constants/routes';
import { useToast } from '@/hooks/use-toast';

import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

const AnnualPostcard = lazy(() => import('./AnnualPostcard'));
const LinkPreview = lazy(() =>
  import('./AnnualPostcard').then((m) => ({ default: m.LinkPreview }))
);
type Preview = {
  link: FootprintLink | null;
  preview: PublicFootprints;
  year: number | null;
  through: string;
};

export default function MapShareDialog({
  year,
  compact = false,
}: {
  year: number | null;
  compact?: boolean;
}) {
  const t = useTranslations('map.share');
  const common = useTranslations('common');
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState('postcard');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  const serial = useRef(0);
  const link = info?.link;
  const shareUrl =
    link && typeof window !== 'undefined'
      ? window.location.origin + ROUTES.MAP_SHARE(link.code)
      : '';
  const period = (y: number | null) => (y === null ? t('all') : String(y));
  const load = async () => {
    const request = ++serial.current;
    const through = localDateKey();
    setFailed(false);
    setInfo(null);
    try {
      // Members may preview their own annual series. Publishing still submits just
      // the displayed link scope and is enforced independently on the server.
      const res = await previewFootprints({ year: null, through });
      if (request !== serial.current) return;
      if (res.success) setInfo({ ...res.data, year, through });
      else setFailed(true);
    } catch {
      if (request === serial.current) setFailed(true);
    }
  };
  const save = async (action: 'publish' | 'revoke') => {
    if (!info || busy) return;
    setBusy(true);
    try {
      const result =
        action === 'revoke' && link
          ? await unpublishFootprints(link.code)
          : await publishFootprints({
              previous: link?.code ?? null,
              year: info.year,
              through: info.through,
            });
      if (result.success) setInfo({ ...info, link: result.data });
      else {
        toast({ variant: 'destructive', description: common('error.unknown') });
        await load();
      }
    } catch {
      toast({ variant: 'destructive', description: common('error.unknown') });
      await load();
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast({ description: common('copied') });
    } catch {
      toast({ variant: 'destructive', description: t('copyManually') });
    }
  };
  const hasPoints =
    info &&
    (info.year === null
      ? info.preview.tripCounts.total > 0
      : info.preview.tripCounts.byYear[info.year] > 0);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        setOpen(value);
        if (value) {
          setPage('postcard');
          void load();
        } else {
          serial.current++;
          setInfo(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size={compact ? 'icon' : 'sm'}
          aria-label={t('button')}
          className="h-10 shrink-0 gap-2"
        >
          <Share2 className="size-4" />
          {!compact && t('button')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>
            {t(page === 'postcard' ? 'privateImage' : 'description')}
          </DialogDescription>
        </DialogHeader>
        {failed ? (
          <Button onClick={load}>{common('retry')}</Button>
        ) : !info ? (
          <Loader2 className="mx-auto size-5 animate-spin" />
        ) : (
          <Tabs className="min-w-0" value={page} onValueChange={setPage}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger disabled={busy} value="postcard">
                {t('postcard')}
              </TabsTrigger>
              <TabsTrigger disabled={busy} value="link">
                {t('publicLink')}
                {link && (
                  <span
                    className="ml-2 size-1.5 rounded-full bg-primary"
                    aria-label={t('current')}
                  />
                )}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="postcard">
              <Suspense fallback={<Loader2 className="mx-auto size-5 animate-spin" />}>
                <AnnualPostcard source={info.preview} year={info.year} through={info.through} />
              </Suspense>
            </TabsContent>
            <TabsContent value="link" className="mt-4 grid gap-4">
              {link && (
                <div className="space-y-2 rounded-xl border p-3">
                  <p className="text-sm font-semibold">{t('current')}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {link.scope
                      ? t('scope', { period: period(link.scope.year), date: link.scope.through })
                      : t('legacy')}
                  </p>
                  <div className="flex gap-2">
                    <Input
                      aria-label={common('shareLink')}
                      value={shareUrl}
                      readOnly
                      onFocus={(e) => e.target.select()}
                      className="min-w-0 flex-1"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={copy}
                      aria-label={common('copy')}
                    >
                      <Copy className="size-4" />
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    disabled={busy}
                    onClick={() => save('revoke')}
                  >
                    <Link2Off className="size-4" />
                    {t('revoke')}
                  </Button>
                </div>
              )}
              <section className="space-y-2">
                <Suspense fallback={<Loader2 className="mx-auto size-5 animate-spin" />}>
                  <LinkPreview source={info.preview} year={info.year} />
                </Suspense>
                <p className="text-sm">
                  {t('scope', { period: period(info.year), date: info.through })}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {!hasPoints ? t('empty') : link ? t('replaceHint') : t('disabledHint')}
                </p>
              </section>
              <Button
                className="w-full gap-2"
                onClick={() => save('publish')}
                disabled={busy || !hasPoints}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : link ? (
                  <RefreshCw className="size-4" />
                ) : (
                  <Share2 className="size-4" />
                )}
                {link ? t('regenerate') : t('generate')}
              </Button>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
