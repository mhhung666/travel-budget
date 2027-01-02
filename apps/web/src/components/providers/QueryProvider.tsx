'use client';
import {
  bindConfirmedWebWrites,
  stopConfirmedWebWrites,
  readConfirmedWebWrites,
  confirmedWebKey,
} from '@/lib/confirmedWebWrites';
import { ConfirmedWebRecovery } from '@/components/expenses/ConfirmedWebRecovery';
import { initializeHistoryNavigation } from '@/lib/historyNavigation';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import type { Persister } from '@tanstack/react-query-persist-client';
import {
  createQueryPersister,
  isTripListKey,
  PERSIST_BUSTER,
  PERSIST_MAX_AGE,
  removeLegacyQueryCache,
} from '@/lib/queryPersister';
import { expenseCreateMutationKey, registerOfflineMutationDefaults } from '@/lib/offlineMutations';
import { bindExpenseOutbox, clearExpenseOutbox, expenseOutboxQueryKey } from '@/lib/expenseOutbox';
import { clearWebTickets } from '@/lib/ticketStorage';
import { onSessionChange } from '@/lib/sessionChange';
import { ROUTES } from '@/constants/routes';
import { SessionChanged } from './SessionChanged';
import { bindQueryAccount, PrivateScopeContext } from './PrivateScope';
import { clearSessionResponseCaches } from '@/lib/sessionCaches';
import { clearTripAccessModes, TripNotFoundError } from '@/hooks/queries/fetcher';

interface QueryPersistenceControls {
  hasPausedMutations: () => boolean;
  clearForLogout: () => Promise<void>;
}

const AuthStateContext = createContext(false);

export function usePrivateScope() {
  return useContext(PrivateScopeContext);
}

/** Server-resolved login state, so public pages do not probe an authenticated action first. */
export function useAuthenticatedSession(): boolean {
  return useContext(AuthStateContext);
}

const QueryPersistenceContext = createContext<QueryPersistenceControls | null>(null);

export function useQueryPersistenceControls(): QueryPersistenceControls {
  const value = useContext(QueryPersistenceContext);
  if (!value) throw new Error('useQueryPersistenceControls must be used inside QueryProvider');
  return value;
}

export async function clearQueryState(
  queryClient: QueryClient,
  persister: Persister
): Promise<void> {
  const cleared = clearSessionResponseCaches();
  try {
    if ('stop' in persister && typeof persister.stop === 'function') persister.stop();
    await queryClient.cancelQueries();
    stopConfirmedWebWrites(queryClient);
    queryClient.clear();
    await clearExpenseOutbox(queryClient);
    clearTripAccessModes();
    await clearWebTickets();
    await persister.removeClient();
  } finally {
    await cleared;
  }
}

function shouldPersistQuery(query: { queryKey: readonly unknown[]; state: { status: string } }) {
  // The persister can retain the previous list on a failed network read.
  // It discards refused reads and never saves the failure itself.
  if (isTripListKey(query.queryKey)) return query.state.status !== 'pending';
  const rootKey = query.queryKey[0];
  const excludedRoots = new Set([
    'expenseOutbox',
    'confirmedWebWrites',
    'notifications',
    'friend-private',
    'mapPhotos',
    'personal-budget',
    'trip-ai-drafts',
    'journey-pass',
  ]);
  const isPhotoQuery = rootKey === 'trip' && query.queryKey[2] === 'photos';
  return !excludedRoots.has(String(rootKey)) && !isPhotoQuery && query.state.status === 'success';
}

/**
 * Client-side TanStack Query provider with offline persistence (ROADMAP #5).
 *
 * One QueryClient per browser session (created lazily in state so it survives
 * re-renders but is never shared across requests on the server). Defaults are
 * tuned for this app: data is fresh for 30s (cuts redundant refetches while
 * navigating between trip tabs), failed queries retry once, and `networkMode`
 * is `online` so offline reads use persisted data without attempting a server
 * action; missing data stays paused until a connection is available.
 *
 * {@link PersistQueryClientProvider} dehydrates the cache to IndexedDB (see
 * {@link createQueryPersister}) and rehydrates it on load, so previously-viewed
 * trips render with no network.
 */
export function QueryProvider({
  cacheScope,
  authenticated,
  children,
}: {
  cacheScope: string;
  authenticated: boolean;
  children: React.ReactNode;
}) {
  const [queryClient] = useState(() => {
    // TanStack starts online and only listens for subsequent browser events.
    // Seed it before children mount or persisted mutations are restored: an
    // offline reload otherwise attempts a write and discards the failed queue.
    if (typeof window !== 'undefined') {
      onlineManager.setOnline(window.navigator.onLine);
    }
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          gcTime: 5 * 60_000,
          retry: (failures, error) => failures < 1 && !(error instanceof TripNotFoundError),
          refetchOnWindowFocus: false,
          networkMode: 'online',
        },
      },
    });
    bindQueryAccount(client, cacheScope);
    // Re-supply the create-expense mutationFn so paused mutations restored from
    // IndexedDB after a reload can be resumed (ROADMAP #5 Phase 2).
    registerOfflineMutationDefaults(client);
    return client;
  });

  const [outbox] = useState(() => {
    bindConfirmedWebWrites(queryClient, cacheScope);
    return bindExpenseOutbox(queryClient, cacheScope);
  });
  const [persister] = useState(() => createQueryPersister(cacheScope));

  useEffect(() => {
    initializeHistoryNavigation();
  }, []);

  useEffect(() => {
    void removeLegacyQueryCache();
  }, []);

  const hasPausedMutations = useCallback(
    () =>
      Object.values(
        queryClient.getQueryData<Record<string, { status: string }>>(expenseOutboxQueryKey) ?? {}
      ).some((entry) => entry.status !== 'done') ||
      Object.values(
        queryClient.getQueryData<Record<string, { status: string }>>(confirmedWebKey) ?? {}
      ).some((e) => e.status === 'pending') ||
      queryClient
        .getMutationCache()
        .getAll()
        .some(
          (mutation) =>
            mutation.state.isPaused ||
            (mutation.options.mutationKey?.[0] === expenseCreateMutationKey[0] &&
              mutation.options.mutationKey?.[1] === expenseCreateMutationKey[1] &&
              mutation.state.status === 'pending')
        ),
    [queryClient]
  );
  const retired = useRef(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!authenticated) return;
    return onSessionChange(() => {
      // The mailbox decision is independent of the signed-in account.
      if (retired.current || window.location.pathname === ROUTES.EMAIL_CHANGE_REVIEW) return;
      retired.current = true;
      setChanged(true);
      // Stop future writes and retry timers for this document. Do not log
      // out the replacement session or delete either user's durable work.
      persister.stop();
      stopConfirmedWebWrites(queryClient);
      queryClient.clear();
    });
  }, [authenticated, persister, queryClient]);

  const [signedOut, setSignedOut] = useState(false);
  const clearForLogout = useCallback(() => {
    // The cookie has already been removed. Hide private UI while storage drains.
    setSignedOut(true);
    return clearQueryState(queryClient, persister);
  }, [persister, queryClient]);
  const controls = useMemo(
    () => ({ hasPausedMutations, clearForLogout }),
    [clearForLogout, hasPausedMutations]
  );

  if (signedOut) return null;
  if (changed) return <SessionChanged />;

  return (
    <AuthStateContext.Provider value={authenticated}>
      <QueryPersistenceContext.Provider value={controls}>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={{
            persister,
            maxAge: PERSIST_MAX_AGE,
            buster: PERSIST_BUSTER,
            dehydrateOptions: {
              shouldDehydrateQuery: shouldPersistQuery,
              shouldDehydrateMutation: (mutation) =>
                mutation.options.mutationKey?.[0] === expenseCreateMutationKey[0] &&
                mutation.options.mutationKey?.[1] === expenseCreateMutationKey[1]
                  ? mutation.state.status === 'pending' && !!mutation.state.context
                  : mutation.state.isPaused,
            },
          }}
          // After the persisted cache + paused mutations are restored, replay any
          // queued offline writes. If still offline they stay paused and TanStack
          // auto-resumes them on reconnect.
          onSuccess={async () => {
            queryClient.setQueryData(expenseOutboxQueryKey, await outbox.read());
            try {
              queryClient.setQueryData(confirmedWebKey, await readConfirmedWebWrites(queryClient));
            } catch {
              /* The recovery query surfaces storage failures without deleting unknown writes. */
            }
            if (!retired.current) void queryClient.resumePausedMutations();
          }}
        >
          <ConfirmedWebRecovery />
          <PrivateScopeContext.Provider value={authenticated ? cacheScope : ''}>
            {children}
          </PrivateScopeContext.Provider>
        </PersistQueryClientProvider>
      </QueryPersistenceContext.Provider>
    </AuthStateContext.Provider>
  );
}
