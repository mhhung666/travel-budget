'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export const StatsReady = createContext(true);
const SetReady = createContext<((ready: boolean) => void) | null>(null);

// Server Actions share a queue. A query count can briefly reach zero between
// the account, report and first page. Let the page signal the end of startup,
// including errors and offline states, before the shell schedules its badge.
export function StatsStartup({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  return (
    <SetReady value={setReady}>
      <StatsReady value={ready}>{children}</StatsReady>
    </SetReady>
  );
}

export function useStatsReady(ready: boolean) {
  const setReady = useContext(SetReady);
  useEffect(() => {
    if (!ready || !setReady) return;
    setReady(true);
    return () => setReady(false);
  }, [ready, setReady]);
}
