'use client';
import { Fragment, useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { BusFront, Plane } from 'lucide-react';
import type { ItineraryRoute } from '@/lib/places/routeTypes';
import { dayLabel } from './FootprintDetails';
import { routePointName, routeTimingLabel, serviceName, transferOrigin } from './routeDisplay';
import { MemberRouteWarnings } from './MemberRouteWarnings';

export function RoutePanel({
  tripId,
  route,
  selection,
  onSelect,
  filtered,
  error,
  offline,
  retry,
}: {
  tripId: string;
  route?: ItineraryRoute;
  selection?: { id: string };
  onSelect: (id?: string) => void;
  filtered: boolean;
  error: boolean;
  offline: boolean;
  retry: () => void;
}) {
  const t = useTranslations('map');
  const locale = useLocale();
  const list = useRef<HTMLDetailsElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!selection || !list.current) return;
    list.current.open = true;
    const frame = requestAnimationFrame(() => {
      const row = active.current;
      const panel = row?.closest<HTMLElement>('#map-list');
      if (!row || !panel) return;
      const rect = row.getBoundingClientRect(),
        bounds = panel.getBoundingClientRect();
      if (rect.top < bounds.top + 8 || rect.bottom > bounds.bottom - 8)
        panel.scrollTop += rect.top - bounds.top - Math.max(8, (bounds.height - rect.height) / 2);
    });
    return () => cancelAnimationFrame(frame);
  }, [selection]);
  if (!route)
    return (
      <div role="status" className="text-xs">
        {offline ? t('routeOffline') : error ? t('routeError') : t('routeLoading')}
        {error && !offline && (
          <button type="button" className="ml-2 min-h-11 underline" onClick={retry}>
            {t('routeRetry')}
          </button>
        )}
      </div>
    );
  const { legs, stays, hasTransport, issues } = route;
  return (
    <div className="space-y-2 text-xs leading-relaxed">
      {error && !offline && (
        <button type="button" className="min-h-11 underline" onClick={retry}>
          {t('routeStale')}
        </button>
      )}
      {filtered && (
        <p role="status" className="text-muted-foreground">
          {t('routeFiltered')}
        </p>
      )}
      {legs.length > 0 && (
        <p className="text-muted-foreground">
          {t('routeHelp')}
          {legs.some((_, i) => transferOrigin(legs, i)) && ' ' + t('routeTransferHint')}
        </p>
      )}
      <MemberRouteWarnings
        issues={issues}
        startDate={route.startDate}
        tripId={tripId}
        offline={offline}
        key={tripId}
      >
        {(pending, count) =>
          (legs.length > 0 || count > 0) && (
            <details ref={list} open={count > 0 || undefined}>
              <summary className="min-h-10 cursor-pointer py-2.5 font-semibold text-primary">
                {legs.length > 0 && <span>{t('routeCount', { count: legs.length })}</span>}
                {legs.length > 0 && count > 0 && ' · '}
                {count > 0 && (
                  <span className="text-foreground">{t('routePendingCount', { count })}</span>
                )}
              </summary>
              <ol className="space-y-1">
                {legs.map((leg, i) => {
                  const current = leg.id === selection?.id;
                  const before = transferOrigin(legs, i);
                  const Icon = leg.mode === 'flight' ? Plane : BusFront;
                  return (
                    <Fragment key={leg.id}>
                      {pending.get(i)}
                      <li>
                        {before && (
                          <p className="mx-2 border-l-2 border-dotted border-muted-foreground py-1 pl-2 text-muted-foreground">
                            {t('routeTransfer', {
                              from: routePointName(before, locale),
                              to: routePointName(leg.from, locale),
                            })}
                          </p>
                        )}
                        <button
                          type="button"
                          ref={current ? active : undefined}
                          aria-pressed={current}
                          data-active={current}
                          data-leg={leg.id}
                          onClick={() => onSelect(current ? undefined : leg.id)}
                          className="w-full rounded-lg border border-transparent px-2 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10"
                        >
                          <span className="mb-0.5 flex items-start gap-1.5 font-medium">
                            <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                            <span>
                              {i + 1} · {t(leg.mode === 'flight' ? 'routeFlight' : 'routeGround')} ·{' '}
                              {serviceName(leg)}
                            </span>
                          </span>
                          <span className="block font-medium">
                            {routePointName(leg.from, locale)} → {routePointName(leg.to, locale)}
                          </span>
                          <span className="block text-balance text-xs tabular-nums [overflow-wrap:anywhere]">
                            {routeTimingLabel(leg, route.startDate, t)}
                          </span>
                          {leg.sameFlightTitles && (
                            <span className="block text-muted-foreground">
                              {t('sameFlight', { count: 1 + leg.sameFlightTitles.length })}
                            </span>
                          )}
                          {(leg.from.approximate || leg.to.approximate) && (
                            <span className="block text-muted-foreground">
                              {t('routeApproximate')}
                            </span>
                          )}
                        </button>
                      </li>
                    </Fragment>
                  );
                })}
                {pending.get(legs.length)}
              </ol>
            </details>
          )
        }
      </MemberRouteWarnings>
      {stays.length > 0 && (
        <details open={!hasTransport}>
          <summary className="min-h-10 cursor-pointer py-2.5 font-medium">{t('stayOrder')}</summary>
          <ol className="space-y-1 border-l-2 pl-2">
            {stays.map(({ day, point }) => (
              <li key={day}>
                {dayLabel(t, day)} · {routePointName(point, locale)}
              </li>
            ))}
          </ol>
        </details>
      )}
      {!legs.length && !stays.length && !issues.length && (
        <p role="status">{t(filtered ? 'routeNoMatches' : 'routeEmpty')}</p>
      )}
    </div>
  );
}
