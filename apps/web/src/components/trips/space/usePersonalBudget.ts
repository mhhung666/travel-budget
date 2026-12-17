'use client';

import { useQuery } from '@tanstack/react-query';
import { matchesPersonalBudget } from '@travel-budget/contracts';
import { getPersonalBudget } from '@/actions';
import { useCurrentUser } from '@/hooks/queries/useTripQueries';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useLocalDay } from '@/hooks/useLocalDay';
import type { TripShell } from '@/types';

export function usePersonalBudget(trip: TripShell | undefined, version: number) {
  const online = useOnlineStatus();
  const active = !!trip?.role && !!trip.ledger && online;
  const account = useCurrentUser(active, { refreshPreference: true });
  const { id, preferred_currency: preferredCurrency } = account.data ?? {};
  const { day, offsetMinutes } = useLocalDay(active);

  const tripId = trip?.id;
  const currency = trip?.ledger?.baseCurrency;
  const showToday =
    !!trip?.start_date && !!trip.end_date && day >= trip.start_date && day <= trip.end_date;
  const showEstimate = currency !== preferredCurrency && (trip?.total_spent ?? 0) > 0;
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
  if (!enabled || !trip || !currency || isError || isFetching) return null;
  return matchesPersonalBudget(data, {
    tripId: trip.id,
    currency,
    preferredCurrency,
    day,
    spent: trip.total_spent,
    total: trip.budget?.total ?? null,
    startDate: trip.start_date,
    endDate: trip.end_date,
  })
    ? data
    : null;
}
