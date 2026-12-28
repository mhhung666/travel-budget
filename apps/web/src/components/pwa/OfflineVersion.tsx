'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

type OfflineBuild = { version: string; build: string };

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
    if (!workers || typeof MessageChannel === 'undefined') return;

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

      const { port1, port2 } = new MessageChannel();
      const timer = window.setTimeout(close, 3000);
      function close() {
        window.clearTimeout(timer);
        port1.onmessage = null;
        port1.close();
      }
      cancel = close;
      port1.onmessage = ({ data }) => {
        close();
        if (
          workers.controller === worker &&
          typeof data?.version === 'string' &&
          /^\d+\.\d+\.\d+$/.test(data.version) &&
          typeof data.build === 'string' &&
          /^[\w-]{8}$/.test(data.build)
        ) {
          setCurrent({ version: data.version, build: data.build });
        }
      };
      try {
        worker.postMessage({ type: 'GET_OFFLINE_BUILD' }, [port2]);
      } catch {
        close();
        port2.close();
      }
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
