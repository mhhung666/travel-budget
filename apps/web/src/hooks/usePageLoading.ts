'use client';

import { useSyncExternalStore } from 'react';
import { needsInitialPlaceholder, type ReadState } from '@/lib/queryReadState';
import { useOnlineStatus } from './useOnlineStatus';

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

/** Match server loading markup on hydration, without delaying client navigation. */
export function useHydrated() {
  return useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
}

/** Pending queries are idle during persistence restore. Do not blank the page
 * in that interval, or replace cached content during a background refetch. */
export function usePageLoading(query: ReadState) {
  const hydrated = useHydrated();
  const online = useOnlineStatus();
  return !hydrated || needsInitialPlaceholder(query, online);
}
