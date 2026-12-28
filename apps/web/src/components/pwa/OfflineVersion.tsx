'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { readOfflineBuild, type OfflineBuild } from './offlineBuild';

/** The page can already be newer than the worker. Ask only the controller,
 * never a waiting worker or the server, and tolerate older silent workers. */
export function OfflineVersion() {
  const t = useTranslations('pwa');
  const [current, setCurrent] = useState<OfflineBuild | null>(null);

  useEffect(() => {
    let workers: ServiceWorkerContainer;
    try {
      workers = navigator.serviceWorker;
    } catch {
      return;
    }
    if (!workers) return;

    let cancel: (() => void) | undefined;
    function read() {
      cancel?.();
      setCurrent(null);
      const worker = workers.controller;
      if (!worker) return;
      if (worker.state === 'activating') {
        worker.addEventListener('statechange', read, { once: true });
        cancel = () => worker.removeEventListener('statechange', read);
        return;
      }
      if (worker.state !== 'activated') return;

      cancel = readOfflineBuild(worker, (value) => {
        if (workers.controller === worker) setCurrent(value);
      });
    }

    function restore(event: PageTransitionEvent) {
      if (event.persisted) read();
    }
    workers.addEventListener('controllerchange', read);
    window.addEventListener('pageshow', restore);
    read();
    return () => {
      workers.removeEventListener('controllerchange', read);
      window.removeEventListener('pageshow', restore);
      cancel?.();
    };
  }, []);

  if (!current) return null;
  const matches =
    current.version === process.env.APP_VERSION && current.build === process.env.APP_BUILD_ID;
  return (
    <>
      <span className="block">{t('offlineVersion', current)}</span>
      {process.env.APP_VERSION && process.env.APP_BUILD_ID && (
        <span className="block font-medium">{matches ? t('buildMatch') : t('buildMismatch')}</span>
      )}
    </>
  );
}
