'use client';

import { Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TravelIcon } from '@/components/TravelIcon';
import { ROUTES } from '@/constants/routes';

/** The header and bottom bar share the same destinations and invitation state. */
export function usePrimaryNavigation(requests: number) {
  const t = useTranslations('nav');
  const friends = useTranslations('friends');
  return [
    { href: ROUTES.TRIPS, label: t('trips'), target: 'trips' },
    { href: ROUTES.MAP, label: t('map'), target: 'map' },
    {
      href: ROUTES.SETTINGS_FRIENDS,
      label: friends('title'),
      target: 'friends',
      description: requests > 0 ? friends('pendingCount', { count: requests }) : undefined,
    },
  ] as const;
}

export function PrimaryNavIcon({
  target,
  active,
  pending,
}: {
  target: ReturnType<typeof usePrimaryNavigation>[number]['target'];
  active: boolean;
  pending?: boolean;
}) {
  if (target !== 'friends')
    return <TravelIcon name={target} accent={active ? 'active' : 'none'} size={22} />;
  return (
    <span className="relative shrink-0" aria-hidden>
      <Users size={21} strokeWidth={active ? 2.5 : 2} />
      {pending && (
        <span className="absolute -right-1 -top-0.5 size-2.5 rounded-full border-2 border-background bg-destructive" />
      )}
    </span>
  );
}
