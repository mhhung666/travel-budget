'use client';

import { useLayoutEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/**
 * Thin top banner shown while the device is offline (ROADMAP #5 Phase 1).
 *
 * Signals that the data on screen comes from the persisted cache rather than a
 * live fetch. Renders nothing when online so it has zero footprint normally.
 */
export function OfflineBanner() {
  const online = useOnlineStatus();
  const t = useTranslations('offline');

  const banner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = banner.current;
    if (online || !node || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    // Use the rendered height, including the safe area and wrapped translations.
    // Very short viewports should keep room for the itinerary and form controls.
    const measure = () => {
      const height = node.offsetHeight;
      const sticky = height > 0 && height <= window.innerHeight / 5;
      node.style.position = sticky ? 'sticky' : 'static';
      root.style.setProperty('--offline-inset', sticky ? height + 'px' : '0px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty('--offline-inset');
    };
  }, [online]);
  if (online) return null;

  return (
    <div
      ref={banner}
      role="status"
      data-offline-banner
      className="top-0 z-40 flex items-center justify-center gap-2 bg-warning px-4 pt-[calc(env(safe-area-inset-top)+0.375rem)] pb-1.5 text-center text-xs font-medium text-warning-foreground shadow-sm"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>{t('banner')}</span>
    </div>
  );
}
