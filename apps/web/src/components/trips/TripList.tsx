'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { TripWithMembers } from '@/types';
import { getTripCardStatus } from '@/lib/tripStatus';
import { rankTripList, sortTripsByDeparture, type TripView } from '@/lib/tripListOrder';
import TripCard from './TripCard';

interface TripListProps {
  estimates?: ReadonlyMap<string, { currency: string; amount: number }>;
  trips: TripWithMembers[];
  now?: Date;
  sort?: TripView['sort'];
  onOpenTrip?: (code: string) => void;
  onCopyCode: (code: string) => void;
  onToggleArchive?: (trip: TripWithMembers) => void;
  onQuickExpense?: (trip: TripWithMembers) => void;
  onQuickExpenseIntent?: (trip: TripWithMembers) => void;
  disabled?: boolean;
}

export default function TripList({
  estimates,
  trips,
  now = new Date(),
  sort = 'default',
  onOpenTrip,
  onCopyCode,
  onToggleArchive,
  onQuickExpense,
  onQuickExpenseIntent,
  disabled,
}: TripListProps) {
  const t = useTranslations('trips');

  // Manual order is chronological across phases. The default still prioritizes
  // ongoing and upcoming trips without changing the global quick-add ranking.
  const groups = useMemo(() => {
    const ordered =
      sort === 'default' ? rankTripList(trips, now) : sortTripsByDeparture(trips, sort);
    const result: { key: string; label: string; trips: TripWithMembers[] }[] = [];
    for (const trip of ordered) {
      const status = getTripCardStatus(trip, now);
      const current =
        sort === 'default' && (status.kind === 'ongoing' || status.kind === 'upcoming');
      const year = trip.start_date?.slice(0, 4);
      const key = current ? 'current' : year || 'no-date';
      const last = result[result.length - 1];
      if (last && last.key === key) {
        last.trips.push(trip);
      } else {
        result.push({
          key,
          label: current ? t('currentGroup') : year || t('noDateGroup'),
          trips: [trip],
        });
      }
    }
    return result;
  }, [trips, sort, t, now]);

  if (!trips || trips.length === 0) {
    return null;
  }

  return (
    <div className="space-y-8">
      {groups.map((group) => (
        <section key={group.key}>
          <h3 className="mb-4 text-lg font-semibold text-foreground">{group.label}</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {group.trips.map((trip) => (
              <TripCard
                key={trip.id}
                trip={trip}
                now={now}
                estimate={estimates?.get(trip.id)}
                onOpenTrip={onOpenTrip}
                onCopyCode={onCopyCode}
                onToggleArchive={onToggleArchive}
                onQuickExpense={onQuickExpense}
                onQuickExpenseIntent={onQuickExpenseIntent}
                disabled={disabled}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
