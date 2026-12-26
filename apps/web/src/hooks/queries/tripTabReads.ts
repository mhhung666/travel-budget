import {
  getTrip,
  getExpenses,
  getSettlement,
  getTripStats,
  getItinerary,
  getChecklists,
  getTripPhotos,
  getNotes,
} from '@/actions';
import type { TripLanding } from '@/types/tripLanding';
import type { Checklist, Settlement, TripStatsData, TripPhoto, TripNote } from '@/types';
import { unwrapActionResult } from '@/lib/actionQuery';
import { tripKeys } from './keys';
import { fetchWithPublicFallback } from './fetcher';

// The page and its link read into the same query. Keep loading, retry and
// public-share behavior identical no matter which starts the first request.
const EMPTY_SETTLEMENT: Settlement = {
  balances: [],
  transactions: [],
  payments: [],
  totalExpenses: 0,
};

const EMPTY_TRIP_STATS: TripStatsData = {
  categoryStats: [],
  tagStats: [],
  totalAmount: 0,
  totalExpenses: 0,
  memberSpends: [],
  memberCount: 0,
  dayCount: 0,
  dayCountSource: 'none',
  avgPerPersonPerDay: 0,
  dailySpend: [],
};

export const tripDetailQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.detail(tripId),
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getTrip,
      { path: '', responseKey: 'trip' },
      null as unknown as TripLanding['trip'],
      authenticated
    ),
});

export const expensesQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.expenses(tripId),
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getExpenses,
      { path: 'expenses', responseKey: 'expenses' },
      [],
      authenticated
    ),
});

export const settlementQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.settlement(tripId),
  // Settlement's public endpoint returns the body directly (no wrapper key).
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getSettlement,
      { path: 'settlement' },
      EMPTY_SETTLEMENT,
      authenticated
    ),
});

export const tripStatsQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.stats(tripId),
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getTripStats,
      { path: 'stats' },
      EMPTY_TRIP_STATS,
      authenticated
    ),
});

export const itineraryQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.itinerary(tripId),
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getItinerary,
      { path: 'itinerary', responseKey: 'itinerary' },
      [],
      authenticated
    ),
});

export const checklistsQuery = (tripId: string, authenticated: boolean) => ({
  queryKey: tripKeys.checklists(tripId),
  queryFn: () =>
    fetchWithPublicFallback(
      tripId,
      getChecklists,
      { path: 'checklists', responseKey: 'checklists' },
      [] as Checklist[],
      authenticated
    ),
});

// Private resources have no public fallback.
export const photosQuery = (tripId: string) => ({
  queryKey: tripKeys.photos(tripId),
  queryFn: async (): Promise<TripPhoto[]> => {
    const res = await getTripPhotos(tripId);
    return unwrapActionResult(res);
  },
  staleTime: 30 * 60 * 1000,
});

export const notesQuery = (tripId: string) => ({
  queryKey: tripKeys.notes(tripId),
  queryFn: async (): Promise<TripNote[]> => {
    const res = await getNotes(tripId);
    return unwrapActionResult(res);
  },
});
