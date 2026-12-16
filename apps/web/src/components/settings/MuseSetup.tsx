'use client';

import { useState } from 'react';
import { Check, ChevronDown, Copy, Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

export function MuseSetup({ endpoint, connected }: { endpoint?: string; connected: boolean }) {
  const t = useTranslations('assistants.transition');
  const [status, setStatus] = useState<'copy' | 'copied' | 'failed'>('copy');

  if (!endpoint)
    return <p className="mb-5 text-sm text-muted-foreground">{t('connectUnavailable')}</p>;

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <details
      key={String(connected)}
      open={!connected}
      className="group mb-5 rounded-2xl border bg-card px-4 sm:px-5"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 py-4 font-semibold [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2 align-middle">
          <Link2 className="size-5 text-primary" aria-hidden />
          {t(connected ? 'another' : 'title')}
        </span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
        />
      </summary>
      <div className="space-y-4 pb-5 text-sm leading-6">
        <p className="text-muted-foreground">{t('body')}</p>
        <ol className="space-y-4">
          {(['endpointLabel', 'connectHint', 'approve'] as const).map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold">{t(step)}</h3>
                {step === 'endpointLabel' ? (
                  <>
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 p-2">
                      <code className="min-w-0 flex-1 basis-40 select-all break-all px-1 text-xs leading-5">
                        {endpoint}
                      </code>
                      <Button
                        type="button"
                        className="min-h-11 w-full sm:w-auto"
                        onClick={() => copy(endpoint)}
                      >
                        {status === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}
                        <span aria-live="polite">{t(status === 'copied' ? 'copied' : 'copy')}</span>
                      </Button>
                    </div>
                    {status === 'failed' && (
                      <p role="alert" className="mt-1 text-destructive">
                        {t('failed')}
                      </p>
                    )}
                  </>
                ) : step === 'connectHint' ? (
                  <>
                    <p className="mt-1 text-muted-foreground">{t('fields')}</p>
                    <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-4 rounded-xl bg-muted/50 px-3 py-2">
                      <dt className="text-muted-foreground">{t('name')}</dt>
                      <dd className="font-medium">Travel Budget</dd>
                      <dt className="text-muted-foreground">MCP URL</dt>
                      <dd>{t('paste')}</dd>
                      <dt className="text-muted-foreground">{t('auth')}</dt>
                      <dd className="font-medium">OAuth</dd>
                    </dl>
                    <p className="text-xs leading-5 text-muted-foreground">{t('optional')}</p>
                  </>
                ) : (
                  <p className="mt-1 text-muted-foreground">{t('approveHint')}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className="rounded-xl bg-primary/5 px-4 py-3">
          <p className="font-semibold">{t('try')}</p>
          <p className="mt-1 select-all">{t('example')}</p>
        </div>
      </div>
    </details>
  );
}
