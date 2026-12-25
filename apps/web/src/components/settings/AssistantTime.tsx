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
  // Even the same UTC time can have different punctuation and day periods in
  // Node and WebKit. Only localize the timestamp after the initial hydration.
  const instant = new Date(value);
  const utc =
    instant
      .toISOString()
      .slice(0, label === 'created' ? 19 : 16)
      .replace('T', ' ') + ' UTC';
  const local = new Intl.DateTimeFormat(locale, {
    year: label === 'permissions.next' ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: label === 'created' ? '2-digit' : undefined,
    timeZoneName: 'short',
  }).format(instant);
  const caption = (date: string) => (label ? t(label, { date }) : date);
  return (
    <time dateTime={value}>
      <ClientQueryBoundary fallback={caption(utc)}>{caption(local)}</ClientQueryBoundary>
    </time>
  );
}
