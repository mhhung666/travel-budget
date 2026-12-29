'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { readOfflineBuild, type OfflineBuild } from './offlineBuild';

/** The page can already be newer than the worker. Ask only the controller,
 * never a waiting worker or the server, and tolerate older silent workers. */
export function OfflineVersion() {
  const t = useTranslations('pwa');
  const [current, setCurrent] = useState<OfflineBuild | 'checking' | 'unavailable'>('checking');

  useEffect(() => {
    const unavailable = () => setCurrent('unavailable');
    let workers: ServiceWorkerContainer;
    try {
      workers = navigator.serviceWorker;
    } catch {
      return unavailable();
    }
    if (!workers) return unavailable();

    let cancel: (() => void) | undefined;
    let confirmed: ServiceWorker | undefined;
    function read() {
      const worker = workers.controller;
      // A restored page can still be controlled by the very same build.
      if (worker?.state === 'activated' && worker === confirmed) return;
      cancel?.();
      confirmed = undefined;
      if (!worker) return unavailable();
      setCurrent('checking');
      if (worker.state === 'activating') {
        worker.addEventListener('statechange', read, { once: true });
        cancel = () => worker.removeEventListener('statechange', read);
        return;
      }
      if (worker.state !== 'activated') return unavailable();

      cancel = readOfflineBuild(
        worker,
        (value) => {
          if (workers.controller !== worker) return;
          confirmed = worker;
          setCurrent(value);
        },
        unavailable
      );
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

  if (typeof current === 'string') {
    return (
      <span className="block">
        {current === 'checking' ? t('offlineVersionChecking') : t('offlineVersionUnavailable')}
      </span>
    );
  }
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
