'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';

export function DraftBackLink({ tripId }: { tripId: string | null }) {
  const from = useSearchParams().get('from');
  const t = useTranslations('assistants');
  const trips = useTranslations('trips.detail');
  // The destination comes from the authorized draft, never an arbitrary return URL.
  const trip = from === 'trip' && tripId;
  return (
    <Link
      href={trip ? ROUTES.TRIP_DETAIL(trip) : ROUTES.SETTINGS_ASSISTANTS}
      prefetch={false}
      className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:underline"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {trip ? trips('backToTrip') : t('title')}
    </Link>
  );
}
