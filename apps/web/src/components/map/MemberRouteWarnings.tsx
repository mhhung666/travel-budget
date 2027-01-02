'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { setRouteIssueIgnored } from '@/actions/map.actions';
import { tripKeys } from '@/hooks/queries/keys';
import { ActionQueryError, reportAccessChanged, unwrapActionResult } from '@/lib/actionQuery';
import type { ItineraryRoute, RouteIssue } from '@/lib/places/routeTypes';
import { RouteIssueList, RouteWarnings } from './RouteWarnings';
import { routeTimingLabel } from './routeDisplay';

type WarningProps = {
  issues: RouteIssue[];
  startDate?: string;
  tripId: string;
  offline: boolean;
  children?: (pending: Map<number, ReactNode[]>, count: number) => ReactNode;
};

export function MemberRouteWarnings(props: WarningProps) {
  if (!props.issues.length) return props.children?.(new Map(), 0) ?? null;
  return <RouteIssuePreferences {...props} />;
}

function RouteIssuePreferences({ issues, startDate, tripId, offline, children }: WarningProps) {
  const t = useTranslations('map');
  const client = useQueryClient();
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState<'routeChanged' | 'routeSaveFailed'>();
  const summary = useRef<HTMLElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const focus = useRef<{ fingerprint: string; ignored: boolean } | null>(null);
  const active = issues.filter((issue) => !issue.ignored);
  const ignored = issues.filter((issue) => issue.ignored);

  useLayoutEffect(() => {
    const target = focus.current;
    if (
      saving ||
      !target ||
      !issues.some((i) => i.fingerprint === target.fingerprint && i.ignored === target.ignored)
    )
      return;
    // The original button moved to another list, possibly inside closed details.
    const next = container.current?.querySelector<HTMLButtonElement>(
      'button[data-issue="' + target.fingerprint + '"]'
    );
    const closed = next?.closest('details:not([open])');
    if (closed && !target.ignored) closed.setAttribute('open', '');
    (closed && target.ignored ? summary.current : next)?.focus();
    focus.current = null;
  }, [issues, saving]);

  async function change(button: HTMLButtonElement, fingerprint: string, ignored: boolean) {
    if (saving || offline) return;
    setSaving(fingerprint);
    setError(undefined);
    const queryKey = tripKeys.mapRoute(tripId);
    try {
      const route = unwrapActionResult(
        await setRouteIssueIgnored({ tripId, fingerprint, ignored })
      );
      await client.cancelQueries({ queryKey });
      if (document.activeElement === button) focus.current = { fingerprint, ignored };
      client.setQueryData<ItineraryRoute>(queryKey, (prior) =>
        prior?.issues.some((i) => i.fingerprint === fingerprint) ? route : prior
      );
    } catch (err) {
      if (reportAccessChanged(err)) {
        void client.resetQueries({ queryKey });
        void client.invalidateQueries({ queryKey: tripKeys.list });
      } else {
        setError(
          err instanceof ActionQueryError && err.code === 'CONFLICT'
            ? 'routeChanged'
            : 'routeSaveFailed'
        );
        void client.invalidateQueries({ queryKey });
      }
    } finally {
      setSaving(undefined);
    }
  }

  function action({ fingerprint, ignored }: RouteIssue, message: string) {
    if (!fingerprint) return null;
    const text = t(
      saving === fingerprint ? 'routeSaving' : ignored ? 'routeRestore' : 'routeIgnore'
    );
    return (
      <button
        type="button"
        className="ml-auto min-h-11 max-w-full rounded px-2 font-medium text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        disabled={offline}
        aria-disabled={!!saving || offline}
        aria-label={text + ' · ' + message}
        data-issue={fingerprint}
        onClick={(event) => change(event.currentTarget, fingerprint, !ignored)}
      >
        {text}
      </button>
    );
  }

  // Share the same preference controls with the timeline. Each warning
  // belongs either to its chronological slot or to the list below it.
  const pending = new Map<number, ReactNode[]>();
  const remaining: RouteIssue[] = [];
  for (const [i, issue] of active.entries()) {
    if (!children || !issue.pendingLeg) {
      remaining.push(issue);
      continue;
    }
    const { index, mode } = issue.pendingLeg;
    const rows = pending.get(index) ?? [];
    const timing = routeTimingLabel(
      { day: issue.day, ...issue.pendingLeg },
      startDate,
      t,
      'warning'
    );
    const heading = [t('routePending'), t(mode === 'flight' ? 'routeFlight' : 'routeGround')].join(
      ' · '
    );
    rows.push(
      <li key={issue.fingerprint ?? 'pending-' + i} data-pending-leg={index}>
        <RouteWarnings issues={[issue]} action={action} heading={heading} timing={timing} />
      </li>
    );
    pending.set(index, rows);
  }
  return (
    <div ref={container} className="space-y-1 [overflow-wrap:anywhere]" aria-busy={!!saving}>
      {children?.(pending, active.length - remaining.length)}
      <RouteWarnings issues={remaining} action={action} />
      {ignored.length > 0 && (
        <details className="rounded-lg border px-2">
          <summary ref={summary} className="min-h-11 cursor-pointer py-3 font-medium">
            {t('routeIgnored', { count: ignored.length })}
          </summary>
          <p className="mb-1 text-muted-foreground">{t('routeIgnoredHint')}</p>
          <RouteIssueList issues={ignored} action={action} />
        </details>
      )}
      {offline && <p className="text-muted-foreground">{t('routePreferenceOffline')}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {t(error)}
        </p>
      )}
    </div>
  );
}
