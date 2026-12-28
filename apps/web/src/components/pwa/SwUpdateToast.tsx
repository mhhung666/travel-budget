'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastTitle,
} from '@/components/ui/toast';
import { readOfflineBuild, type OfflineBuild } from './offlineBuild';

const RELOAD_WINDOW_MS = 5_000;

// Only the tab that requested this worker may reload. A slow handover must not
// refresh the page long after the user has gone back to editing.
function applyUpdate(
  workers: ServiceWorkerContainer,
  requested: ServiceWorker,
  listeners: AbortController,
  onDelay: () => void
) {
  const { signal } = listeners;
  const deadline = Date.now() + RELOAD_WINDOW_MS;
  const defer = () => {
    listeners.abort();
    onDelay();
  };
  const timer = window.setTimeout(defer, RELOAD_WINDOW_MS);
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  // Give the form its first edit before changing the notice.
  document.addEventListener('input', defer, { signal, once: true });

  const reloadWhenReady = () => {
    // WebKit can hand over control while the new worker is still activating.
    if (workers.controller !== requested || requested.state !== 'activated') return;
    if (Date.now() >= deadline) return defer();
    listeners.abort();
    window.location.reload();
  };
  workers.addEventListener('controllerchange', reloadWhenReady, { signal });
  requested.addEventListener('statechange', reloadWhenReady, { signal });
  requested.postMessage({ type: 'SKIP_WAITING' });
}

type Notice = { dismiss: () => void } & (
  | { phase: 'downloading' | 'applying' | 'deferred' }
  | { phase: 'ready'; worker: ServiceWorker; apply: () => void }
);

function UpdateDescription({ worker }: { worker: ServiceWorker }) {
  const t = useTranslations('pwa');
  const [target, setTarget] = useState<{ worker: ServiceWorker; value: OfflineBuild }>();
  useEffect(() => readOfflineBuild(worker, (value) => setTarget({ worker, value })), [worker]);
  // A second download may replace an installed worker before the user clicks.
  return target?.worker === worker ? t('updateTarget', target.value) : t('updateDescription');
}

// Keep the update independent of the single transient toast slot. Recording
// an expense can temporarily take priority without losing the waiting worker.
export function SwUpdateToast({ paused }: { paused: boolean }) {
  const t = useTranslations('pwa');
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const listeners = new AbortController();
    const { signal } = listeners;

    async function observeUpdates() {
      let workers: ServiceWorkerContainer;
      let reg: ServiceWorkerRegistration;
      let existing: ServiceWorkerRegistration | undefined;
      try {
        workers = navigator.serviceWorker;
        existing = await workers.getRegistration();
        if (signal.aborted) return;
        // Serwist may register after hydration.
        reg = existing ?? (await workers.ready);
      } catch {
        // Storage restrictions can deny service worker access entirely.
        return;
      }
      if (signal.aborted) return;

      let dismissed: ServiceWorker | undefined;
      let applying = false;
      function sync() {
        if (applying || signal.aborted) return;
        // Observe both when a newer download replaces an already waiting version.
        reg.installing?.addEventListener('statechange', sync, { signal });
        reg.waiting?.addEventListener('statechange', sync, { signal });
        const worker = reg.waiting ?? reg.installing;
        if (!reg.active || !worker || worker === dismissed || worker.state === 'redundant') {
          setNotice(null);
          return;
        }
        const dismiss = () => {
          dismissed = worker;
          setNotice(null);
        };
        if (worker !== reg.waiting) {
          setNotice({ phase: 'downloading', dismiss });
          return;
        }
        setNotice({
          phase: 'ready',
          worker,
          dismiss,
          apply() {
            if (applying || signal.aborted || reg.waiting !== worker) return;
            applying = true;
            setNotice({ phase: 'applying', dismiss });
            applyUpdate(workers, worker, listeners, () => {
              if (dismissed !== worker) setNotice({ phase: 'deferred', dismiss });
            });
          },
        });
      }
      let checking = false;
      async function check() {
        sync();
        if (
          checking ||
          applying ||
          !reg.active ||
          reg.installing ||
          reg.waiting ||
          !navigator.onLine
        )
          return;
        checking = true;
        try {
          await reg.update();
        } catch {
          // Keep listening and try again when connectivity returns.
        } finally {
          checking = false;
          sync();
        }
      }
      reg.addEventListener('updatefound', sync, { signal });
      workers.addEventListener('controllerchange', sync, { signal });
      window.addEventListener('online', check, { signal });
      window.addEventListener(
        'pageshow',
        (event) => {
          if (event.persisted) void check();
        },
        { signal }
      );
      if (existing?.active) void check();
      else sync();
    }

    void observeUpdates();
    return () => listeners.abort();
  }, []);

  if (!notice || paused) return null;
  const { phase, dismiss } = notice;
  return (
    <Toast
      key={phase === 'downloading' ? 'download' : 'update'}
      open
      type="background"
      duration={Infinity}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <div className="grid min-w-0 flex-[1_1_10rem] gap-1">
        <ToastTitle>
          {phase === 'downloading' ? t('updateDownloading') : t('updateTitle')}
        </ToastTitle>
        {phase !== 'downloading' && (
          <ToastDescription>
            {phase === 'ready' ? (
              <UpdateDescription worker={notice.worker} />
            ) : (
              <span role="status">
                {phase === 'applying' ? t('updateApplying') : t('updateDeferred')}
              </span>
            )}
          </ToastDescription>
        )}
      </div>
      {phase === 'ready' && (
        <ToastAction
          altText={t('updateAction')}
          onClick={(event) => {
            event.preventDefault();
            notice.apply();
          }}
        >
          {t('updateAction')}
        </ToastAction>
      )}
      <ToastClose />
    </Toast>
  );
}
