'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { setRouteIssueIgnored } from '@/actions/map.actions';
import { tripKeys } from '@/hooks/queries/keys';
import { ActionQueryError, reportAccessChanged, unwrapActionResult } from '@/lib/actionQuery';
import type { ItineraryRoute, RouteIssue } from '@/lib/places/routeTypes';
import { RouteIssueList, RouteWarnings } from './RouteWarnings';

export function MemberRouteWarnings({
  issues,
  tripId,
  offline,
}: {
  issues: RouteIssue[];
  tripId: string;
  offline: boolean;
}) {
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
    (next?.closest('details:not([open])') ? summary.current : next)?.focus();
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

  return (
    <div ref={container} className="space-y-1 [overflow-wrap:anywhere]" aria-busy={!!saving}>
      <RouteWarnings issues={active} action={action} />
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
