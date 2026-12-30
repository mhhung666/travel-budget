'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { deleteAccount, getAccountDeletionPreview } from '@/actions/accountDeletion.actions';
import { PasswordInput } from '@/components/PasswordInput';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { useQueryPersistenceControls } from '@/components/providers/QueryProvider';
import { SettingsSubpage } from '@/components/settings/SettingsSubpage';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ROUTES } from '@/constants/routes';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Link, useRouter } from '@/i18n/navigation';
import type { DeletionPreview } from '@/lib/accountDeletion';
import { checkLocalDeletion, clearDeletedAccount } from '@/lib/accountDeletionLocal';
import { checkTabAccount } from '@/lib/sessionChange';
import { checkDeletionResult, logout } from '@/lib/webSession';

const buttonClass = 'h-auto min-h-11 max-w-full whitespace-normal';
type Failure = 'signedOut' | 'failed' | 'changed' | 'unknown' | 'pending' | 'unavailable';

export default function DeleteAccountPage() {
  const t = useTranslations('settings.deletion');
  const account = useExpectedAccount();
  const online = useOnlineStatus();
  const [hidden, setHidden] = useState(false);
  // Drop credentials before a back/forward cache snapshot. Keep only the
  // original request id for a read-only result check after reconnecting.
  const attemptRef = useRef<{ account: string; id: string } | null>(null);
  useEffect(() => {
    const hide = () => setHidden(true);
    const show = () => setHidden(false);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);
  return (
    <SettingsSubpage title={t('title')}>
      <div className="space-y-4">
        <p>{t('effect')}</p>
        <p className="text-sm leading-relaxed">{t('prepare')}</p>
        <p className="text-sm leading-relaxed text-muted-foreground">{t('recovery')}</p>
        {!hidden &&
          (online && account ? (
            <DeletionForm key={account} account={account} attemptRef={attemptRef} />
          ) : (
            <p role="status">{t(online ? 'signedOut' : 'offline')}</p>
          ))}
      </div>
    </SettingsSubpage>
  );
}

function DeletionForm({
  account,
  attemptRef,
}: {
  account: string;
  attemptRef: React.RefObject<{ account: string; id: string } | null>;
}) {
  const t = useTranslations('settings.deletion');
  const password = useTranslations('settings.password');
  const sessions = useTranslations('settings.sessions');
  const common = useTranslations('common');
  const router = useRouter();
  const client = useQueryClient();
  const restoring = useIsRestoring();
  const { hasPausedMutations } = useQueryPersistenceControls();
  const [preview, setPreview] = useState<DeletionPreview>();
  const [failure, setFailure] = useState<Failure>();
  const [receiptPending, setReceiptPending] = useState(false);
  const [credential, setCredential] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(Date.now);
  const mounted = useRef(false);
  const lock = useRef(false);

  const finish = useCallback(async () => {
    let status = 'deleted';
    try {
      await clearDeletedAccount(account, client);
    } catch {
      status = 'incomplete';
    }
    try {
      sessionStorage.setItem('travel-budget:deletion', status);
    } catch {
      // This confirmation is optional if the browser blocks session storage.
    }
    try {
      await logout(account);
    } finally {
      window.location.replace(ROUTES.HOME);
    }
  }, [account, client]);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    async function load() {
      const last = attemptRef.current;
      if (last?.account === account) {
        const status = await checkDeletionResult(account, last.id);
        if (cancelled) return;
        if (status === 'deleted') return finish();
        if (status !== 'unconfirmed') return setFailure(status);
        // The transaction may still be committing. Keep its id until a
        // fresh, explicitly confirmed submission replaces it.
        setReceiptPending(true);
      }
      const result = await getAccountDeletionPreview(account);
      if (cancelled) return;
      checkTabAccount(result);
      if (result.success) setPreview(result.data);
      else if (last?.account === account) setFailure('unknown');
      else setFailure(result.code === 'UNAUTHORIZED' ? 'signedOut' : 'failed');
    }
    void load().catch(() => {
      if (!cancelled) setFailure(attemptRef.current?.account === account ? 'unknown' : 'failed');
    });
    return () => {
      mounted.current = false;
      cancelled = true;
    };
  }, [account, refresh, attemptRef, finish]);

  useEffect(() => {
    if (!waitUntil) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= waitUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [waitUntil]);

  function clearConfirmation() {
    setCredential('');
    setConfirmed(false);
    setInvalid(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !preview ||
      preview.trips.length ||
      !credential ||
      !confirmed ||
      lock.current ||
      Date.now() < waitUntil ||
      !navigator.onLine
    )
      return;
    lock.current = true;
    setBusy(true);
    clearConfirmation();
    try {
      const local = await checkLocalDeletion(account);
      if (!mounted.current) return;
      if (local !== 'ready') return setFailure(local);
      if (restoring || hasPausedMutations() || client.isMutating()) return setFailure('pending');
      if (!navigator.onLine) return setFailure('failed');
      const requestId = crypto.randomUUID();
      setReceiptPending(false);
      attemptRef.current = { account, id: requestId };
      const result = checkTabAccount(
        await deleteAccount(
          {
            current_password: credential,
            confirmed: true,
            requestId,
          },
          account
        )
      );
      if (result.success) {
        await finish();
        return;
      }
      if (result.code === 'INTERNAL_ERROR') return setFailure('unknown');
      attemptRef.current = null;
      if (!mounted.current) return;
      if (result.error === 'INVALID_CURRENT_PASSWORD') setInvalid(true);
      else if (result.code === 'RATE_LIMITED') {
        const time = Date.now();
        setNow(time);
        setWaitUntil(time + Math.max(1, result.retryAfter ?? 30) * 1000);
      } else {
        setFailure(
          result.code === 'UNAUTHORIZED'
            ? 'signedOut'
            : result.code === 'RESOURCE_CHANGED'
              ? 'changed'
              : 'failed'
        );
      }
    } catch {
      if (mounted.current) setFailure(attemptRef.current ? 'unknown' : 'unavailable');
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const cancel = (
    <Button
      type="button"
      variant="outline"
      className={buttonClass}
      disabled={busy}
      onClick={() => {
        if (lock.current) return;
        clearConfirmation();
        router.replace(ROUTES.SETTINGS);
      }}
    >
      {common('cancel')}
    </Button>
  );
  const canCheckResult = receiptPending || failure === 'unknown';
  const reload = (
    <Button
      type="button"
      variant="outline"
      className={buttonClass}
      disabled={busy}
      onClick={() => {
        if (lock.current) return;
        clearConfirmation();
        setFailure(undefined);
        setPreview(undefined);
        setRefresh((v) => v + 1);
      }}
    >
      <RefreshCw aria-hidden />
      {canCheckResult ? t('checkResult') : sessions('refresh')}
    </Button>
  );
  const reviewActions = (
    <div className="flex flex-wrap gap-3">
      {!canCheckResult && cancel}
      {reload}
    </div>
  );
  if (failure)
    return (
      <div className="space-y-3">
        <p role="alert">{t(failure)}</p>
        {failure === 'signedOut' ? (
          <Button asChild className={buttonClass}>
            <Link href={ROUTES.LOGIN}>{password('login')}</Link>
          </Button>
        ) : (
          reviewActions
        )}
      </div>
    );
  if (!preview) return <p role="status">{common('loading')}</p>;
  const receiptWarning = receiptPending && <p role="alert">{t('unknown')}</p>;
  if (preview.trips.length)
    return (
      <section className="space-y-3">
        {receiptWarning}
        <h2 className="font-semibold">{t('blocked')}</h2>
        <ul className="divide-y rounded-xl border bg-card">
          {preview.trips.map((trip) => (
            <li key={trip.code}>
              <Link
                className="flex min-h-11 items-center gap-2 p-4 hover:bg-muted"
                href={ROUTES.TRIP_SETTINGS(trip.code)}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">
                    {trip.name}{' '}
                    {trip.archived && (
                      <span className="text-sm text-muted-foreground">{t('archived')}</span>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t(trip.soleAdmin ? 'transfer' : 'leave')}
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        {reviewActions}
      </section>
    );

  const limited = waitUntil > now;
  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-4">
      {receiptWarning}
      <p className="font-semibold">@{preview.username}</p>
      <div className="space-y-2">
        <Label htmlFor="deletion-password">{password('current')}</Label>
        <PasswordInput
          id="deletion-password"
          label={password('current')}
          value={credential}
          onChange={(e) => {
            setCredential(e.target.value);
            setInvalid(false);
          }}
          required
          aria-invalid={invalid}
          autoComplete="current-password"
          maxLength={1024}
          disabled={busy || limited}
        />
        {invalid && (
          <p role="alert" className="text-sm text-destructive">
            {password('currentInvalid')}
          </p>
        )}
        {limited && (
          <p role="status">
            {sessions('limited', { seconds: Math.ceil((waitUntil - now) / 1000) })}
          </p>
        )}
      </div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed">
        <input
          type="checkbox"
          required
          className="mt-0.5 size-5 shrink-0"
          checked={confirmed}
          disabled={busy || limited}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        {t('confirm')}
      </label>
      <div className="flex flex-wrap gap-3">
        {receiptPending ? reload : cancel}
        <Button
          type="submit"
          variant="destructive"
          disabled={busy || !confirmed || !credential || limited || restoring}
          className={buttonClass}
        >
          {busy ? t('saving') : t('remove')}
        </Button>
      </div>
    </form>
  );
}
