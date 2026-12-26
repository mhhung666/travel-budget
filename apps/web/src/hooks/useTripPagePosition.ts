'use client';

import { useLayoutEffect, useRef } from 'react';
import { tripIdFromPath } from '@/lib/quickAdd';

/**
 * The router can consider a new page visible even when its first row is
 * underneath the sticky trip header. Adjust only plain forward links, not
 * history restoration, deep links, or opening a sheet on the current page.
 */
export function useTripPagePosition(pathname: string) {
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    const restore = () => {
      previous.current = window.location.pathname;
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useLayoutEffect(() => {
    const changed = previous.current !== pathname;
    previous.current = pathname;
    if (!changed || !tripIdFromPath(pathname) || window.scrollY <= 0) return;
    if (window.location.hash || window.location.search) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
}
