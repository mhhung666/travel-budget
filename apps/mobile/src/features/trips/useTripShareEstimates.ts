import { useQueries } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { TRIP_ESTIMATE_BATCH_SIZE, tripShareEstimatesSchema } from '@travel-budget/contracts';
import type { Trip } from '@/api/contracts';
import { baseCurrency } from '@/api/ledger';
import { useAuth } from '@/features/auth/AuthProvider';
import { useOnline } from '@/providers/useOnline';

/** Optional member-only numbers. Leaving the list discards the observations and their results. */
export function useTripShareEstimates(trips: Trip[], listVersion: number) {
  const { manager, user, status } = useAuth();
  const focused = useIsFocused();
  const online = useOnline();
  const version = manager.getSignInVersion();
  const eligible = new Map(trips.filter((trip) => trip.mySpent > 0).map((trip) => [trip.id, trip]));
  const ids = [...eligible.keys()].sort();
  const batches: string[][] = [];
  if (status === 'signedIn' && user && online && focused) {
    for (let i = 0; i < ids.length; i += TRIP_ESTIMATE_BATCH_SIZE)
      batches.push(ids.slice(i, i + TRIP_ESTIMATE_BATCH_SIZE));
  }
  const offsetMinutes = -new Date().getTimezoneOffset();
  const results = useQueries({
    queries: batches.map((batch) => ({
      queryKey: [
        manager.api.environment,
        user?.id,
        'trip-share-estimates',
        version,
        listVersion,
        batch,
        offsetMinutes,
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        manager.requestAs(
          user!.id,
          '/me/trip-share-estimates?' +
            batch.map((id) => 'tripId=' + encodeURIComponent(id)).join('&') +
            '&offsetMinutes=' +
            offsetMinutes,
          tripShareEstimatesSchema,
          { signal }
        ),
      retry: false,
      gcTime: 0,
    })),
  });
  const estimates = new Map<string, { amount: number; currency: string }>();
  for (const { data, isError, isFetching } of results) {
    if (!data || isFetching || isError) continue;
    for (const row of data.items) {
      const trip = eligible.get(row.tripId);
      if (
        !trip ||
        row.mySpent !== trip.mySpent ||
        row.ledger.baseCurrency !== baseCurrency(trip) ||
        data.displayCurrency === row.ledger.baseCurrency
      )
        continue;
      estimates.set(row.tripId, { amount: row.displayAmount, currency: data.displayCurrency });
    }
  }
  return estimates;
}
