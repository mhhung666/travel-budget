import { useLocale, useTranslations } from 'next-intl';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { placeLabel } from '@/lib/places/labels';
import type { RouteIssue } from '@/lib/places/routeTypes';

type IssueListProps = {
  issues: RouteIssue[];
  action?: (issue: RouteIssue, message: string) => ReactNode;
};

export function RouteIssueList({ issues, action }: IssueListProps) {
  const t = useTranslations('map');
  const locale = useLocale();
  const pointName = (point: RouteIssue['from'] | null) => {
    if (!point) return point === null ? t('routeUnknownEndpoint') : '?';
    const name = placeLabel(point, locale);
    return point.code && !name.includes(point.code) ? name + ' (' + point.code + ')' : name;
  };
  return (
    <ul className={action ? 'divide-y divide-current/10' : 'space-y-1'}>
      {issues.map((issue, index) => {
        const { kind, day, fromDay, title, from, to } = issue;
        const message = t(`routeIssue.${kind}`, {
          day,
          fromDay: fromDay ?? day,
          title: title || '',
          from: pointName(from),
          to: pointName(to),
        });
        const route =
          kind === 'conflict' && (from || to) ? pointName(from) + ' → ' + pointName(to) : '';
        const detail = [
          issue.alternativeFrom !== undefined &&
            t('routeConflictFrom', { place: pointName(issue.alternativeFrom) }),
          issue.alternativeTo !== undefined &&
            t('routeConflictTo', { place: pointName(issue.alternativeTo) }),
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <li
            key={issue.fingerprint ?? index}
            className={action ? 'flex flex-wrap items-center gap-x-2 py-1' : undefined}
          >
            <span className="min-w-0 flex-1 basis-36">
              {message}
              {route && <strong className="block font-medium">{route}</strong>}
              {detail && <span className="block">{detail}</span>}
            </span>
            {action?.(issue, [message, route, detail].filter(Boolean).join(' '))}
          </li>
        );
      })}
    </ul>
  );
}

export function RouteWarnings({
  issues,
  action,
  heading,
  timing,
}: IssueListProps & { heading?: string; timing?: string }) {
  const t = useTranslations('map');
  if (!issues.length) return null;
  return (
    <div
      role="note"
      className="space-y-1 rounded-lg border border-warning/35 bg-warning/5 p-2 text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]"
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        {heading ?? t('routeWarnings')}
      </p>
      {timing && <p className="text-pretty tabular-nums">{timing}</p>}
      <RouteIssueList issues={issues} action={action} />
    </div>
  );
}
