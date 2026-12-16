'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { intlLocale } from '@/lib/relativeTime';

export function AssistantTime({
  value,
  label,
}: {
  value: string;
  label?: 'created' | 'lastUsed' | 'expires' | 'slidingExpires' | 'permissions.next';
}) {
  const locale = intlLocale(useLocale());
  const t = useTranslations('assistants');
  function format(timeZone?: string) {
    const date = new Intl.DateTimeFormat(locale, {
      year: label === 'permissions.next' ? undefined : 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: label === 'created' ? '2-digit' : undefined,
      timeZoneName: 'short',
      timeZone,
    }).format(new Date(value));
    return label ? t(label, { date }) : date;
  }
  return (
    <time dateTime={value}>
      <ClientQueryBoundary fallback={format('UTC')}>{format()}</ClientQueryBoundary>
    </time>
  );
}
