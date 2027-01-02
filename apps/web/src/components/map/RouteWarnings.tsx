import { useLocale, useTranslations } from 'next-intl';
import { TriangleAlert } from 'lucide-react';
import { placeLabel } from '@/lib/places/labels';
import type { RouteIssue } from '@/lib/places/routeTypes';

export function RouteWarnings({ issues }: { issues: RouteIssue[] }) {
  const t = useTranslations('map');
  const locale = useLocale();
  if (!issues.length) return null;
  return (
    <div
      role="note"
      className="space-y-1 rounded-lg border border-warning/35 bg-warning/5 p-2 text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]"
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        {t('routeWarnings')}
      </p>
      <ul className="space-y-1">
        {issues.map(({ kind, day, fromDay, title, from, to }, index) => (
          <li key={index}>
            {t(`routeIssue.${kind}`, {
              day,
              fromDay: fromDay ?? day,
              title: title || '',
              from: from ? placeLabel(from, locale) : '?',
              to: to ? placeLabel(to, locale) : '?',
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
