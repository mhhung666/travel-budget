'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Monitor, RefreshCw, Smartphone } from 'lucide-react';
import { listAccountSessions, revokeAccountSession } from '@/actions/session.actions';
import type { AccountSession } from '@/lib/accountSessions';
import { checkTabAccount } from '@/lib/sessionChange';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { Button } from '@/components/ui/button';
import { PasswordInput } from '@/components/PasswordInput';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type Failure = 'failed' | 'signedOut' | 'unknown' | 'changed';
const buttonClass = 'h-auto min-h-11 max-w-full whitespace-normal';

// Login details live only in this account's mounted page. Never hydrate or persist them.
export function SessionList({ account }: { account: string }) {
  const t = useTranslations('settings.sessions');
  const password = useTranslations('settings.password');
  const common = useTranslations('common');
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale === 'jp' ? 'ja' : locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const [rows, setRows] = useState<AccountSession[]>();
  const [failure, setFailure] = useState<Failure>();
  const [revision, setRevision] = useState(0);
  const [target, setTarget] = useState<AccountSession>();
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState('');
  // A suspended document may receive its old RPC replies after pagehide or
  // even after a new read on pageshow. Only the current page may apply them.
  const generation = useRef(0);
  const lock = useRef(false);
  const refresh = useRef<HTMLButtonElement>(null);
  const [credential, setCredential] = useState('');
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!waitUntil) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= waitUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [waitUntil]);

  useEffect(() => {
    function invalidate() {
      generation.current++;
    }
    function hide() {
      invalidate();
      lock.current = false;
      setBusy(false);
      setFailure(undefined);
      setRevoked(false);
      setCredential('');
      setTarget(undefined);
      setRows(undefined);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) setRevision((n) => n + 1);
    }
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      invalidate();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, []);

  useEffect(() => {
    const page = generation.current;
    let cancelled = false;
    if (navigator.onLine) {
      void listAccountSessions(account)
        .then((result) => {
          if (cancelled || page !== generation.current) return;
          checkTabAccount(result);
          if (result.success) setRows(result.data);
          else setFailure(result.code === 'UNAUTHORIZED' ? 'signedOut' : 'failed');
        })
        .catch(() => {
          if (!cancelled && page === generation.current) setFailure('failed');
        });
    }
    return () => {
      cancelled = true;
    };
  }, [account, revision]);

  function reload() {
    if (lock.current) return;
    setFailure(undefined);
    setRows(undefined);
    setRevoked(false);
    setRevision((v) => v + 1);
  }

  async function revoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !target?.handle ||
      !credential ||
      lock.current ||
      Date.now() < waitUntil ||
      !navigator.onLine
    )
      return;
    const page = generation.current;
    lock.current = true;
    setBusy(true);
    setRevoked(false);
    setError('');
    setCredential('');
    try {
      const result = await revokeAccountSession(
        { handle: target.handle, current_password: credential },
        account
      );
      if (page !== generation.current) return;
      checkTabAccount(result);
      if (result.success) {
        setRows(result.data);
        setRevoked(true);
      } else if (result.error === 'INVALID_CURRENT_PASSWORD' || result.code === 'RATE_LIMITED') {
        if (result.code === 'RATE_LIMITED') {
          const time = Date.now();
          setNow(time);
          setWaitUntil(time + Math.max(1, result.retryAfter ?? 30) * 1000);
        } else setError(password('currentInvalid'));
        return;
      } else {
        setFailure(
          result.code === 'UNAUTHORIZED'
            ? 'signedOut'
            : result.code === 'RESOURCE_CHANGED'
              ? 'changed'
              : 'unknown'
        );
      }
    } catch {
      // A lost reply does not mean the session is still active. Offer a read only.
      if (page !== generation.current) return;
      setFailure('unknown');
    } finally {
      if (page === generation.current) {
        lock.current = false;
        setBusy(false);
      }
    }
    setTarget(undefined);
  }

  const label = (row: AccountSession) => (row.kind === 'app' ? t('app') : row.device || t('web'));
  if (failure)
    return (
      <div className="space-y-4">
        <p role="alert">{t(failure)}</p>
        {failure === 'signedOut' ? (
          <Button asChild className={buttonClass}>
            <Link href={ROUTES.LOGIN}>{password('login')}</Link>
          </Button>
        ) : (
          <Button ref={refresh} onClick={reload} className={buttonClass}>
            {t('refresh')}
          </Button>
        )}
      </div>
    );
  if (!rows) return <p role="status">{common('loading')}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-prose flex-1 basis-72 text-sm text-muted-foreground">{t('help')}</p>
        <Button
          ref={refresh}
          type="button"
          variant="outline"
          disabled={busy}
          className={buttonClass}
          onClick={reload}
        >
          <RefreshCw aria-hidden />
          {t('refresh')}
        </Button>
      </div>
      {revoked && (
        <p role="status" className="font-medium text-primary">
          {t('success')}
        </p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {rows.map((row) => {
          const Icon = row.kind === 'web' ? Monitor : Smartphone;
          const start = format.format(new Date(row.createdAt));
          return (
            <li key={row.handle ?? 'current'} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <h2 className="flex flex-wrap items-center gap-2 font-semibold">
                  <Icon aria-hidden className="size-5 shrink-0 text-primary" />
                  {label(row)}
                  {!row.handle && (
                    <span className="rounded-md bg-primary/10 px-2 py-1 text-sm text-foreground">
                      {t('current')}
                    </span>
                  )}
                </h2>
                <p className="text-sm">{t('started', { date: start })}</p>
                <p className="text-sm text-muted-foreground">
                  {t('expires', { date: format.format(new Date(row.expiresAt)) })}
                </p>
              </div>
              {row.handle && (
                <Button
                  type="button"
                  variant="outline"
                  className={buttonClass}
                  aria-label={t('revokeLabel', { device: label(row), date: start })}
                  onClick={() => {
                    setTarget(row);
                    setError('');
                  }}
                >
                  {t('revoke')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-muted-foreground">
        {t('legacy')}{' '}
        <Link
          className="font-medium text-primary underline underline-offset-4"
          href={ROUTES.SETTINGS_SECURITY}
        >
          {password('title')}
        </Link>
      </p>
      <AlertDialog
        open={!!target}
        onOpenChange={(open) => {
          if (!open && !lock.current) {
            setCredential('');
            setTarget(undefined);
          }
        }}
      >
        <AlertDialogContent
          className="max-h-[85dvh] w-[calc(100%_-_2rem)] overflow-y-auto rounded-xl [overflow-wrap:anywhere]"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            refresh.current?.focus();
          }}
        >
          <AlertDialogTitle>{t('confirm')}</AlertDialogTitle>
          <AlertDialogDescription>{t('effect')}</AlertDialogDescription>
          {target && (
            <p className="font-medium">
              {label(target)} · {format.format(new Date(target.createdAt))}
            </p>
          )}
          <form className="space-y-4" onSubmit={revoke}>
            <div className="space-y-2">
              <Label htmlFor="session-password">{password('current')}</Label>
              <PasswordInput
                label={password('current')}
                id="session-password"
                value={credential}
                onChange={(event) => {
                  setCredential(event.target.value);
                  setError('');
                }}
                required
                maxLength={1024}
                autoComplete="current-password"
                disabled={busy}
              />
            </div>
            {now < waitUntil && (
              <p role="status">{t('limited', { seconds: Math.ceil((waitUntil - now) / 1000) })}</p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <AlertDialogFooter className="gap-2">
              <AlertDialogCancel className={buttonClass} disabled={busy}>
                {common('cancel')}
              </AlertDialogCancel>
              <Button
                type="submit"
                variant="destructive"
                disabled={busy || !credential || now < waitUntil}
                className={buttonClass}
              >
                {busy ? t('revoking') : t('revoke')}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
