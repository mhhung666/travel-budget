'use client';

import { createContext, useCallback, useEffect, useState, type ReactNode } from 'react';

export const MapWait = createContext<{
  track?: (node: HTMLDivElement | null) => void;
  slow: boolean;
}>({ slow: false });

// The route fallback, data reads and dynamic canvas can replace each other in
// one commit. Count the continuous wait, then reset once the map is usable.
export function MapLoadingBoundary({ children }: { children: ReactNode }) {
  const [waiting, setWaiting] = useState(false);
  const [slow, setSlow] = useState(false);
  const track = useCallback((node: HTMLDivElement | null) => setWaiting(node !== null), []);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), 5_000);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return <MapWait.Provider value={{ track, slow }}>{children}</MapWait.Provider>;
}
