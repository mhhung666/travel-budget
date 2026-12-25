'use client';

import { useState } from 'react';
import { Check, ChevronDown, Copy, Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { Button } from '@/components/ui/button';
import { localDateKey } from '@/lib/tripStatus';

function connectionName() {
  const now = new Date();
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join('');
  return `Travel Budget ${localDateKey(now).replaceAll('-', '')}-${time}`;
}

export function MusePrompt({ endpoint, upgrade = false }: { endpoint: string; upgrade?: boolean }) {
  const t = useTranslations('assistants.transition');
  const [status, setStatus] = useState<'copy' | 'copied' | 'failed'>('copy');
  const [name, setName] = useState(connectionName);

  const message = (name: string) =>
    t(upgrade ? 'upgradePrompt' : 'prompt', { name }) + ' ' + endpoint;
  async function copy() {
    // The settings tab may have been open since a previous connection.
    const current = connectionName();
    setName(current);
    try {
      await navigator.clipboard.writeText(message(current));
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 p-2">
        <p className="min-w-0 flex-1 basis-48 select-all [overflow-wrap:anywhere] px-1 text-sm leading-6">
          <ClientQueryBoundary fallback={message('Travel Budget')}>
            {message(name)}
          </ClientQueryBoundary>
        </p>
        <Button
          type="button"
          className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
          onClick={copy}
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
  );
}

export function MuseSetup({ endpoint, connected }: { endpoint?: string; connected: boolean }) {
  const t = useTranslations('assistants.transition');
  if (!endpoint)
    return <p className="mb-5 text-sm text-muted-foreground">{t('connectUnavailable')}</p>;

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
            <li key={step} className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-[1_1_10rem]">
                <h3 className="font-semibold">{t(step)}</h3>
                {step === 'endpointLabel' ? (
                  <MusePrompt endpoint={endpoint} />
                ) : (
                  <p className="mt-1 text-muted-foreground">
                    {t(step === 'connectHint' ? 'card' : 'approveHint')}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
        <p className="text-muted-foreground">{t('changes')}</p>
        <div className="rounded-xl bg-primary/5 px-4 py-3">
          <p className="font-semibold">{t('try')}</p>
          <p className="mt-1 select-all">{t('example')}</p>
        </div>
      </div>
    </details>
  );
}
