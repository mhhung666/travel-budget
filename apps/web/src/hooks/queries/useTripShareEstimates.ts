'use client';

import { useQueries } from '@tanstack/react-query';
import { TRIP_ESTIMATE_BATCH_SIZE } from '@travel-budget/contracts';
import { getTripShareEstimates } from '@/actions';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import type { TripWithMembers } from '@/types';
import { useCurrentUser } from './useTripQueries';

export function useTripShareEstimates(trips: TripWithMembers[], listVersion: number) {
  const online = useOnlineStatus();
  const user = useCurrentUser(true, { refreshPreference: true }).data;
  const currency = user?.preferred_currency;
  const eligible = new Map(
    trips
      .filter((trip) => trip.my_spent > 0 && (trip.ledger?.baseCurrency ?? 'TWD') !== currency)
      .map((trip) => [trip.id, trip])
  );
  const ids = [...eligible.keys()].sort();
  const batches: string[][] = [];
  if (online && currency) {
    for (let i = 0; i < ids.length; i += TRIP_ESTIMATE_BATCH_SIZE)
      batches.push(ids.slice(i, i + TRIP_ESTIMATE_BATCH_SIZE));
  }
  const offsetMinutes = -new Date().getTimezoneOffset();
  const results = useQueries({
    queries: batches.map((batch) => ({
      queryKey: ['trip-share-estimates', user?.id, currency, listVersion, batch, offsetMinutes],
      queryFn: async () => {
        const result = await getTripShareEstimates(batch, offsetMinutes);
        if (!result.success) throw new Error(result.error);
        return result.data;
      },
      retry: false,
      gcTime: 0,
    })),
  });
  const estimates = new Map<string, { amount: number; currency: string }>();
  for (const { data, isError } of results) {
    if (isError || !data || data.displayCurrency !== currency) continue;
    for (const row of data.items) {
      const trip = eligible.get(row.tripId);
      // Never pair a newly computed estimate with an older source total.
      if (
        !trip ||
        trip.my_spent !== row.mySpent ||
        (trip.ledger?.baseCurrency ?? 'TWD') !== row.ledger.baseCurrency
      )
        continue;
      estimates.set(row.tripId, { amount: row.displayAmount, currency });
    }
  }
  return estimates;
}
