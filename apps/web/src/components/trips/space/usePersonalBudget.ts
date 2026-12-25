'use client';

import { useQuery } from '@tanstack/react-query';
import { matchesPersonalBudget } from '@travel-budget/contracts';
import { getPersonalBudget } from '@/actions';
import { useCurrentUser } from '@/hooks/queries/useTripQueries';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useLocalDay } from '@/hooks/useLocalDay';
import type { TripShell, TripWithMembers } from '@/types';

export function usePersonalBudget(trip: TripShell | TripWithMembers | undefined, version: number) {
  const online = useOnlineStatus();
  const fromList = trip && 'my_spent' in trip;
  const spent = fromList ? trip.my_spent : trip?.total_spent;
  // A projected total has no matching server estimate yet. Let the write go
  // first and request the estimate when the confirmed shell replaces it.
  const active =
    !!trip?.ledger && (fromList || !!trip.role) && online && !('expenseProjection' in trip);
  const account = useCurrentUser(active, { refreshPreference: true });
  const { id, preferred_currency: preferredCurrency } = account.data ?? {};
  const { day, offsetMinutes } = useLocalDay(active);

  const tripId = trip?.id;
  const currency = trip?.ledger?.baseCurrency;
  const showToday =
    !!trip?.start_date && !!trip.end_date && day >= trip.start_date && day <= trip.end_date;
  const showEstimate = currency !== preferredCurrency && (spent ?? 0) > 0;
  const enabled =
    active &&
    !!tripId &&
    !!id &&
    !!preferredCurrency &&
    !account.isError &&
    (showToday || showEstimate || trip?.budget?.total != null);
  const { data, isError, isFetching } = useQuery({
    queryKey: [
      'personal-budget',
      id,
      preferredCurrency,
      tripId,
      currency,
      day,
      offsetMinutes,
      version,
      enabled,
    ],
    queryFn: async () => {
      if (!tripId) throw new Error('Missing trip');
      const result = await getPersonalBudget(tripId, offsetMinutes);
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
    enabled,
    retry: false,
    gcTime: 0,
  });
  if (!enabled || !trip || spent === undefined || !currency || isError || isFetching) return null;
  return matchesPersonalBudget(data, {
    tripId: trip.id,
    currency,
    preferredCurrency,
    day,
    spent,
    total: trip.budget?.total ?? null,
    startDate: trip.start_date,
    endDate: trip.end_date,
  })
    ? data
    : null;
}
