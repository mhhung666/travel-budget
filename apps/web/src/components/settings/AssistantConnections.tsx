'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Unplug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { MuseSetup } from './MuseSetup';
import { AssistantTime } from './AssistantTime';

type Connection = {
  id: string;
  name: string;
  range: string;
  createdAt?: string;
  lastUsedAt?: string;
  expiresAt: string;
  autoRenew: boolean;
  upgradedAt?: string;
  summary: string;
  count: number;
  permissions: ReactNode;
  drafts: ReactNode;
  editor: ReactNode;
  revoke: () => Promise<'revoked' | 'inactive' | 'failed'>;
};

export function AssistantConnections({
  connections,
  endpoint,
  nextDraftExpiry,
}: {
  connections: Connection[];
  endpoint?: string;
  nextDraftExpiry?: number;
}) {
  const t = useTranslations('assistants');
  const router = useRouter();
  const [removed, setRemoved] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [target, setTarget] = useState<string>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Refresh the server-rendered links and the permission editor's affected count together.
  useEffect(() => {
    if (nextDraftExpiry === undefined) return;
    const timer = window.setTimeout(
      () => router.refresh(),
      Math.max(0, nextDraftExpiry - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [nextDraftExpiry, router]);
  const active = connections.filter((c) => !removed.includes(c.id));
  const current = active.find((c) => c.id === target);
  const identity = (c: Connection) => c.name + ' · #' + c.id.slice(-8);
  const connectionTimes = (c: Connection) => (
    <>
      {c.createdAt && (
        <p>
          <AssistantTime value={c.createdAt} label="created" />
        </p>
      )}
      <p>{c.lastUsedAt ? <AssistantTime value={c.lastUsedAt} label="lastUsed" /> : t('unused')}</p>
    </>
  );

  async function confirm(connection: Connection) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const result = await connection.revoke();
      if (result === 'revoked' || result === 'inactive') {
        setRemoved((ids) => [...ids, connection.id]);
        setNotice(t('permissions.' + result, { name: identity(connection) }));
        setTarget(undefined);
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
      // Reconcile the list even if a response was lost after the database write.
      router.refresh();
    }
  }

  return (
    <>
      <p aria-live="polite" className="mb-4 text-sm font-medium text-primary empty:hidden">
        {notice}
      </p>
      <MuseSetup endpoint={endpoint} connected={active.length > 0} />
      {!active.length && !endpoint && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      {active.length > 1 && (
        <p className="mb-4 text-sm leading-6 text-muted-foreground">{t('permissions.multiple')}</p>
      )}
      {active.map((c) => (
        <article key={c.id} className="mb-4 space-y-3 rounded-2xl border bg-card p-4 sm:p-5">
          <header className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="break-words text-lg font-semibold">{c.name}</h2>
                <span className="font-mono text-xs text-muted-foreground">#{c.id.slice(-8)}</span>
              </div>
              <p className="mt-1 break-words text-sm font-medium">{c.range}</p>
            </div>
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {t('connected')}
            </span>
          </header>
          <div className="flex flex-wrap gap-x-4 text-xs leading-5 text-muted-foreground">
            {connectionTimes(c)}
            <p>
              <AssistantTime
                value={c.expiresAt}
                label={c.autoRenew ? 'slidingExpires' : 'expires'}
              />
            </p>
          </div>
          {c.upgradedAt && (
            <div role="status" className="rounded-xl bg-primary/5 p-3 text-sm leading-6">
              <p className="mb-1 flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold text-primary">{t('permissions.upgraded')}</span>
                <span className="text-xs text-muted-foreground">
                  <AssistantTime value={c.upgradedAt} />
                </span>
              </p>
              <p>{t('permissions.useNewCard')}</p>
            </div>
          )}
          <details className="border-t text-sm">
            <summary className="cursor-pointer py-3 font-medium">{c.summary}</summary>
            {c.permissions}
          </details>
          {c.count > 0 && (
            <details open className="rounded-xl bg-primary/5 px-3">
              <summary className="cursor-pointer py-3 text-sm font-semibold text-primary">
                {t('permissions.pendingCount', { count: c.count })}
              </summary>
              {c.drafts}
            </details>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {c.editor}
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 text-destructive hover:text-destructive"
              aria-label={t('permissions.revokeName', { name: identity(c) })}
              onClick={() => {
                setTarget(c.id);
                setFailed(false);
                setNotice('');
              }}
            >
              <Unplug aria-hidden />
              {t('revoke')}
            </Button>
          </div>
        </article>
      ))}
      <AlertDialog
        open={!!current}
        onOpenChange={(open) => {
          if (!pending && !open) setTarget(undefined);
        }}
      >
        {current && (
          <AlertDialogContent
            className="max-h-[90dvh] overflow-y-auto"
            onEscapeKeyDown={(event) => {
              if (pending) event.preventDefault();
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('permissions.revokeTitle', { name: identity(current) })}
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2">
                  <p className="break-words font-medium text-foreground">
                    {current.range} · {t('permissions.pendingCount', { count: current.count })}
                  </p>
                  {connectionTimes(current)}
                  <p>{t('permissions.consequences')}</p>
                  <p>{t('manage')}</p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {failed && (
              <p role="alert" className="text-sm text-destructive">
                {t('permissions.revokeFailed')}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>{t('permissions.cancel')}</AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() => confirm(current)}
              >
                {t(
                  pending
                    ? 'permissions.revoking'
                    : failed
                      ? 'permissions.retry'
                      : 'permissions.confirmRevoke'
                )}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </>
  );
}
