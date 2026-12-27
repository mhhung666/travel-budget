'use client';

import { useEffect, useEffectEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';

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
  // Let the form handle its first edit before the toast re-renders subscribers.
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

export function SwUpdateToast() {
  const t = useTranslations('pwa');
  const { toast } = useToast();
  const showUpdate = useEffectEvent(
    (
      workers: ServiceWorkerContainer,
      reg: ServiceWorkerRegistration,
      listeners: AbortController
    ) => {
      let applying = false;
      const notice = toast({
        title: t('updateTitle'),
        description: t('updateDescription'),
        duration: Infinity,
        action: (
          <ToastAction
            altText={t('updateAction')}
            onClick={(event) => {
              if (applying || listeners.signal.aborted || !reg.waiting) return;
              event.preventDefault();
              applying = true;
              notice.update({
                description: <span role="status">{t('updateApplying')}</span>,
                action: undefined,
              });
              applyUpdate(workers, reg.waiting, listeners, () => {
                notice.update({
                  description: <span role="status">{t('updateDeferred')}</span>,
                });
              });
            }}
          >
            {t('updateAction')}
          </ToastAction>
        ),
      });
      workers.addEventListener(
        'controllerchange',
        () => {
          if (!applying) notice.dismiss();
        },
        { signal: listeners.signal, once: true }
      );
      return notice.dismiss;
    }
  );

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const listeners = new AbortController();
    const { signal } = listeners;
    let dismiss: (() => void) | undefined;

    async function observeUpdates() {
      let workers: ServiceWorkerContainer;
      let existing: ServiceWorkerRegistration | undefined;
      try {
        workers = navigator.serviceWorker;
        existing = await workers.getRegistration();
      } catch {
        // Storage restrictions can deny service worker access entirely.
        return;
      }
      if (signal.aborted) return;
      // Serwist may register after hydration.
      const reg = existing ?? (await workers.ready);
      if (signal.aborted) return;

      const checkWaiting = () => {
        if (!dismiss && reg.active && reg.waiting) dismiss = showUpdate(workers, reg, listeners);
      };
      // An updatefound event fired before hydration won't be delivered again.
      const observeInstall = () => {
        reg.installing?.addEventListener('statechange', checkWaiting, { signal });
        checkWaiting();
      };
      reg.addEventListener('updatefound', observeInstall, { signal });
      observeInstall();

      if (existing?.active && !reg.installing && !reg.waiting && navigator.onLine) {
        // A failed network check leaves the current worker and its listeners in place.
        await reg.update().catch(() => {});
      }
    }

    void observeUpdates();
    return () => {
      listeners.abort();
      dismiss?.();
    };
  }, []);

  return null;
}
