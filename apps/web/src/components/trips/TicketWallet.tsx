'use client';

import { openTicketPdf } from '@/lib/ticketPdf';
import { useCallback, useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  Check,
  ChevronRight,
  Clipboard,
  Download,
  FileText,
  ImageIcon,
  Ticket as TicketIcon,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { sortTickets, type Ticket } from '@travel-budget/contracts';
import { TicketSession, type WalletSnapshot } from '@travel-budget/companion';
import { webTickets } from '@/lib/ticketStorage';
import { webSource } from '@/lib/ticketSource';
import { localDateKey } from '@/lib/tripStatus';
import { usePrivateScope } from '@/components/providers/QueryProvider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog';

type Props = {
  trip: { id: string; hash_code: string };
  initial?: string;
  label?: string;
  compact?: boolean;
};
export function TicketWalletButton({ trip, initial, label, compact }: Props) {
  const t = useTranslations('ticketWallet');
  const scope = usePrivateScope();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={compact ? 'ghost' : 'outline'}
          className={compact ? 'min-h-11 gap-1 px-2 text-primary' : 'gap-2'}
        >
          <TicketIcon aria-hidden className="size-4" />
          {label ?? t('title')}
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent className="max-h-[calc(100dvh-6rem)] w-[calc(100%-1rem)] min-w-0 overflow-y-auto rounded-2xl p-4 [overflow-wrap:anywhere] sm:p-6">
          <DialogTitle className="flex items-center gap-2 pr-10">
            <TicketIcon aria-hidden className="size-5 text-primary" />
            {t('title')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('desc')}</DialogDescription>
          {scope ? (
            <Wallet key={scope + trip.id} scope={scope} trip={trip} initial={initial} />
          ) : (
            <p role="alert">{t('notAllowed')}</p>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

function Wallet({ trip, scope, initial }: Props & { scope: string }) {
  const t = useTranslations('ticketWallet');
  const [session] = useState(
    () => new TicketSession(webSource(trip.id), webTickets(scope, trip.id, trip.hash_code))
  );
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const [selected, select] = useState(initial);
  useEffect(() => {
    const refresh = () =>
      document.hidden ? session.close() : void session.refresh(navigator.onLine);
    refresh();
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      session.close();
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [session]);
  useEffect(() => {
    if (!state.copies.size) return;
    const until = Math.min(...[...state.copies.values()].map((copy) => copy.expires));
    const timer = window.setTimeout(
      () => void session.refresh(navigator.onLine),
      Math.max(0, until - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [state.copies, session]);
  const today = localDateKey(new Date());
  const rows = sortTickets(state.items, today);
  const current = rows.find((row) => row.activityId === selected);
  const when = (ticket: Ticket) =>
    [
      ticket.date === today ? t('today') : (ticket.date ?? t('day', { day: ticket.dayNumber })),
      ticket.time,
    ]
      .filter(Boolean)
      .join(' · ');
  const offline = state.status === 'offline';
  if (state.status === 'loading') return <p role="status">{t('loading')}</p>;
  if (state.status === 'denied') return <p role="alert">{t('notAllowed')}</p>;
  if (state.status === 'failed')
    return (
      <>
        <p role="alert">{t('failed')}</p>
        <Button onClick={() => void session.refresh(navigator.onLine)}>{t('retry')}</Button>
      </>
    );
  return (
    <>
      {offline && (
        <p role="status" className="rounded-lg bg-muted p-3 text-sm">
          {t('offline')}
        </p>
      )}
      {state.issue && (
        <p role="alert" className="text-sm text-destructive">
          {t(state.issue)}
        </p>
      )}
      {current ? (
        <div className="min-w-0">
          <Button
            variant="ghost"
            onClick={() => select(undefined)}
            disabled={!!state.busy}
            className="mb-2 min-h-11 px-1"
          >
            ← {t('back')}
          </Button>
          <Booking
            key={current.activityId}
            ticket={current}
            when={when(current)}
            state={state}
            session={session}
          />
        </div>
      ) : rows.length ? (
        <ul className="min-w-0 divide-y overflow-hidden rounded-xl border">
          {rows.map((ticket) => (
            <li key={ticket.activityId}>
              <button
                className="flex min-h-14 w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted"
                onClick={() => select(ticket.activityId)}
              >
                <span className="min-w-0 grow">
                  <span className="block text-sm font-medium tabular-nums text-[var(--ticket)]">
                    {when(ticket)}
                  </span>
                  <span className="block font-semibold">{ticket.title}</span>
                </span>
                {state.copies.has(ticket.activityId) && (
                  <Check
                    className="size-4 shrink-0 text-primary"
                    aria-label={t('until', {
                      date: new Date(state.copies.get(ticket.activityId)!.expires).toLocaleString(),
                    })}
                  />
                )}
                <ChevronRight aria-hidden className="size-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-5 text-muted-foreground">{t(offline ? 'noCopies' : 'empty')}</p>
      )}
    </>
  );
}

function Booking({
  ticket,
  when,
  state,
  session,
}: {
  ticket: Ticket;
  when: string;
  state: WalletSnapshot;
  session: TicketSession;
}) {
  const t = useTranslations('ticketWallet');
  const locale = useLocale();
  const [copied, setCopied] = useState<'copy' | 'copied' | 'copyFailed'>('copy');
  const id = ticket.activityId;
  const copy = state.copies.get(id);
  const busy = !!state.busy;
  const code = ticket.confirmationCode;
  return (
    <article className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <header className="bg-[#095247] px-4 py-4 text-white">
        <div className="text-sm tabular-nums text-[#c1f2db]">{when}</div>
        <h3 className="mt-1 text-xl font-semibold">{ticket.title}</h3>
      </header>
      <div className="grid min-w-0 gap-3 px-4 py-4">
        {code.trim() && (
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{t('code')}</p>
            <p className="select-all whitespace-pre-wrap font-mono text-2xl font-semibold">
              {code}
            </p>
            <Button
              variant="ghost"
              type="button"
              className="min-h-11 px-0 text-primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  setCopied('copied');
                } catch {
                  setCopied('copyFailed');
                }
              }}
            >
              <Clipboard aria-hidden className="size-4" />
              <span aria-live="polite">{t(copied)}</span>
            </Button>
          </div>
        )}
        {ticket.files.map((file, i) => {
          const pdf = file.contentType === 'application/pdf';
          const Icon = pdf ? FileText : ImageIcon;
          return (
            <Button
              variant="outline"
              className="h-auto min-h-12 min-w-0 flex-wrap justify-between gap-1 whitespace-normal"
              key={file.id}
              disabled={busy}
              onClick={() => void session.preview(id, file.id)}
            >
              <span className="inline-flex items-center gap-2">
                <Icon className="size-4" aria-hidden />
                {t(pdf ? 'pdf' : 'image', { index: i + 1 })}
              </span>
              <span className="text-primary">{t('full')}</span>
            </Button>
          );
        })}
        {busy && <p role="status">{t('working')}</p>}
      </div>
      <div className="border-t border-dashed px-4 py-4">
        <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
          {copy
            ? t('until', {
                date: new Date(copy.expires).toLocaleString(locale === 'jp' ? 'ja' : locale),
              })
            : t('privacy')}
        </p>
        <Button
          disabled={busy}
          type="button"
          className="h-auto min-h-11 w-full whitespace-normal"
          variant={copy ? 'outline' : 'default'}
          onClick={() => void (copy ? session.forget(id) : session.save(id))}
        >
          {copy ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Download aria-hidden className="size-4" />
          )}
          {t(copy ? 'remove' : 'save')}
        </Button>
      </div>
      {state.preview && <Preview data={state.preview} title={ticket.title} close={session.hide} />}
    </article>
  );
}

function Preview({
  data,
  title,
  close,
}: {
  data: NonNullable<WalletSnapshot['preview']>;
  title: string;
  close: () => void;
}) {
  const t = useTranslations('ticketWallet');
  const [large, zoom] = useState(false);
  const bindBlob = useCallback(
    (node: HTMLAnchorElement | HTMLImageElement | null) => {
      if (!node) return;
      const url = URL.createObjectURL(
        new Blob([data.bytes.slice()], { type: data.file.contentType })
      );
      if (node instanceof HTMLAnchorElement) node.href = url;
      else node.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [data]
  );
  const pdf = data.file.contentType === 'application/pdf';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="z-[2010] h-dvh max-w-none grid-rows-[auto_minmax(0,1fr)] gap-1 overflow-hidden border-none p-2 sm:rounded-none"
      >
        <DialogTitle className="flex min-h-11 items-center gap-2 pr-12">
          <span className="min-w-0 grow truncate text-base">{title}</span>
          <Button variant="outline" aria-label={t('zoom')} onClick={() => zoom(!large)}>
            {large ? <ZoomOut /> : <ZoomIn />}
          </Button>
        </DialogTitle>
        {pdf ? (
          <PdfPages data={data} title={title} large={large} bindBlob={bindBlob} />
        ) : (
          <div className="overflow-auto bg-white">
            <button
              type="button"
              onClick={() => zoom(!large)}
              aria-label={t('zoom')}
              className={
                large
                  ? 'block h-[200%] w-[200%] cursor-zoom-out'
                  : 'block h-full w-full cursor-zoom-in'
              }
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private in-memory blob, never pass to the optimizer */}
              <img alt={title} ref={bindBlob} className="h-full w-full object-contain" />
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PdfPages({
  data,
  title,
  large,
  bindBlob,
}: {
  data: NonNullable<WalletSnapshot['preview']>;
  title: string;
  large: boolean;
  bindBlob: (node: HTMLAnchorElement | null) => void | (() => void);
}) {
  const t = useTranslations('ticketWallet');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, show] = useState(1);
  const [result, setResult] = useState<{ count: number; rendered: number }>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    let task: Awaited<ReturnType<typeof openTicketPdf>> | undefined;
    const draw = async () => {
      task = await openTicketPdf(data.bytes);
      if (!active) {
        await task.destroy();
        return;
      }
      const doc = await task.promise;
      const sheet = await doc.getPage(page);
      const base = sheet.getViewport({ scale: 1 });
      const viewport = sheet.getViewport({ scale: 2048 / Math.max(base.width, base.height) });
      const target = canvas.current;
      if (!target || !active) return;
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      await sheet.render({ canvas: target, viewport }).promise;
      if (active) setResult({ rendered: page, count: doc.numPages });
    };
    void draw().catch(() => {
      if (active) fail(true);
    });
    return () => {
      active = false;
      void task?.destroy().catch(() => {});
    };
  }, [page, data]);
  const ready = result?.rendered === page;
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2">
      <div key={page} className="min-h-0 grow overflow-auto bg-white">
        {!ready && (
          <p role="status" className="p-4 text-black">
            {failed ? t('file') : t('loading')}
          </p>
        )}
        <canvas
          ref={canvas}
          aria-label={title + ' · ' + page}
          hidden={!ready}
          className={
            large ? 'h-[200%] w-[200%] max-w-none object-contain' : 'h-full w-full object-contain'
          }
        />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1 pb-[env(safe-area-inset-bottom)]">
        {result && result.count > 1 && (
          <>
            <Button variant="ghost" onClick={() => show(page - 1)} disabled={!ready || page === 1}>
              {t('prevPage')}
            </Button>
            <span aria-live="polite">
              {page} / {result.count}
            </span>
            <Button
              variant="ghost"
              onClick={() => show(page + 1)}
              disabled={!ready || page === result.count}
            >
              {t('nextPage')}
            </Button>
          </>
        )}
        <Button asChild variant="outline">
          <a ref={bindBlob} target="_blank" rel="noreferrer">
            {t('openPdf')}
          </a>
        </Button>
      </div>
    </div>
  );
}
