'use client';

import type { UpgradeOffer } from '@/lib/mcp/oauth/grants';
import {
  tripScopes,
  requiresAcknowledgement,
  requiresAdmin,
  isCreationScope,
  prerequisites,
  scopeLabels,
  type TripScope,
} from '@/lib/mcp/access';
import { PermissionPresets } from '@/components/settings/PermissionPresets';
import { enabledScopes, selectionSummary } from '@/lib/mcp/permissions';
import { PermissionFields } from '@/components/settings/AssistantPermissions';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

function Decisions({ count, all, summary }: { summary: string; count: number; all: boolean }) {
  const { pending } = useFormStatus();
  const t = useTranslations('assistants');
  return (
    <div className="sticky bottom-0 z-10 mt-5 flex flex-wrap items-center justify-end gap-2 border-t bg-background py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <span className="mr-auto text-sm font-medium">
        {all ? t('permissions.all') : t('permissions.tripCount', { count })} ·{' '}
        {t('permissions.' + summary)}
      </span>
      <Button
        type="submit"
        name="decision"
        formNoValidate
        value="deny"
        variant="outline"
        disabled={pending}
      >
        {t('deny')}
      </Button>
      <Button type="submit" name="decision" value="allow" disabled={(!all && !count) || pending}>
        {all ? t('permissions.allowAll') : t('allow', { count })}
      </Button>
    </div>
  );
}

export function ConsentForm({
  trips,
  offer,
  requested,
  decide,
}: {
  offer?: UpgradeOffer | null;
  trips: { id: string; name: string; isAdmin?: boolean; startDate?: string }[];
  requested: string[];
  decide: (data: FormData) => Promise<void>;
}) {
  const t = useTranslations('assistants');
  const [all, setAll] = useState(false);
  const [choices, setChoices] = useState<Record<string, TripScope[]>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [allScopes, setAllScopes] = useState<TripScope[]>([]);
  const [confirmed, setConfirmed] = useState<TripScope[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [separate, setSeparate] = useState(false);
  if (offer && !separate) {
    const missing = offer.scopes.filter((scope) => !requested.includes(scope));
    return (
      <form action={decide} className="space-y-4">
        <h2 className="text-lg font-semibold">{t('permissions.complete')}</h2>
        <p className="text-sm">{t('permissions.switchHint')}</p>
        {missing.length > 0 ? (
          <div role="alert" className="rounded-lg border p-3 text-sm">
            <p>{t('permissions.missing')}</p>
            <code className="break-all">{missing.join(' ')}</code>
          </div>
        ) : (
          <>
            <input type="hidden" name="permissions" value={JSON.stringify(offer.scopes)} />
            <ul className="divide-y rounded-lg border px-3 text-sm">
              {offer.scopes.map((s) => (
                <li key={s} className="py-2">
                  {requiresAcknowledgement(s) ? (
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        required
                        className="size-4 shrink-0"
                        type="checkbox"
                        name={'ack:' + s}
                      />
                      {t(scopeLabels[s])}
                    </label>
                  ) : (
                    t(scopeLabels[s])
                  )}
                </li>
              ))}
            </ul>
            <label className="flex gap-2 text-sm font-medium">
              <input required className="size-4 shrink-0" type="checkbox" name="allTrips" />
              {t('permissions.replace')}
            </label>
            {offer.offline && !requested.includes('offline_access') && (
              <p className="text-sm text-destructive">{t('permissions.noRefresh')}</p>
            )}
            {offer.offline && requested.includes('offline_access') && (
              <label className="flex gap-2 text-sm">
                <input className="size-4 shrink-0" type="checkbox" name="offline_access" />
                {t('offline')}
              </label>
            )}
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="submit" name="decision" value="deny" variant="outline" formNoValidate>
            {t('deny')}
          </Button>
          {!missing.length && (
            <Button type="submit" name="decision" value="upgrade">
              {t('permissions.complete')}
            </Button>
          )}
        </div>
        <button
          type="button"
          className="min-h-11 text-sm text-primary underline"
          onClick={() => setSeparate(true)}
        >
          {t('permissions.separate')}
        </button>
      </form>
    );
  }
  const groups = trips
    .filter((trip) => selected.includes(trip.id))
    .map((trip) => ({
      ...trip,
      name: [trip.name, trip.startDate].filter(Boolean).join(' · '),
      allowed: tripScopes.filter(
        (s) => !isCreationScope(s) && requested.includes(s) && (!requiresAdmin(s) || trip.isAdmin)
      ),
      scopes: choices[trip.id] ?? [],
    }));
  const matches = new Set(
    trips.filter((trip) =>
      [trip.name, trip.startDate].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    )
  );
  return (
    <form action={decide}>
      <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4 has-[:checked]:border-primary">
        <input
          type="checkbox"
          name="allTrips"
          checked={all}
          className="mt-0.5 size-5 shrink-0 accent-primary"
          onChange={(e) => {
            setAll(e.target.checked);
            setRemoved([]);
          }}
        />
        <span>
          <span className="block font-semibold">{t('permissions.all')}</span>
          <span className="mt-1 block text-sm leading-6 text-muted-foreground">
            {t('permissions.allHint')}
          </span>
        </span>
      </label>
      {all ? (
        <PermissionFields
          allowed={requested}
          initial={allScopes}
          current={confirmed}
          onSelection={(value, ack) => {
            setAllScopes(value);
            setConfirmed(ack);
          }}
        />
      ) : (
        <fieldset className="space-y-2">
          <legend className="mb-3 font-medium">{t('select')}</legend>
          {!trips.length && <p role="status">{t('noTrips')}</p>}
          {trips.length > 1 && (
            <input
              type="search"
              aria-label={t('permissions.search')}
              placeholder={t('permissions.search')}
              className="h-11 w-full rounded-xl border bg-background px-3"
              value={query}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {trips.length > 0 && matches.size === 0 && (
            <p role="status" className="text-sm">
              {t('permissions.noResults')}
            </p>
          )}
          <div className="max-h-60 space-y-2 overflow-y-auto">
            {trips.map((trip) => {
              const checked = selected.includes(trip.id);

              return (
                <div
                  key={trip.id}
                  hidden={!checked && !matches.has(trip)}
                  className="rounded-xl border bg-card px-4 py-1 has-[:checked]:border-primary"
                >
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      name="trip"
                      value={trip.id}
                      checked={checked}
                      disabled={!checked && selected.length >= 20}
                      onChange={(e) => {
                        setRemoved([]);
                        if (!e.target.checked) setChoices({ ...choices, [trip.id]: [] });
                        setSelected(
                          e.target.checked
                            ? [...selected, trip.id]
                            : selected.filter((id) => id !== trip.id)
                        );
                      }}
                    />
                    <span className="min-w-0 break-words font-medium">
                      {trip.name}
                      {trip.startDate && (
                        <span className="block text-xs text-muted-foreground">
                          {trip.startDate}
                        </span>
                      )}
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
          {groups.length > 0 && (
            <>
              <h2 className="pt-4 font-semibold">
                {t('permissions.title')} · {t('permissions.tripCount', { count: groups.length })}
              </h2>
              <PermissionPresets
                groups={groups}
                apply={(values) => {
                  setRemoved([]);
                  setChoices(Object.fromEntries(groups.map((g, i) => [g.id, values[i]])));
                }}
              />
              {groups.map((trip) => (
                <details key={trip.id} className="rounded-xl border bg-card px-3 text-sm">
                  <summary className="cursor-pointer break-words py-3 font-medium">
                    {trip.name} · {t('permissions.customize')} ({trip.scopes.length})
                  </summary>
                  {tripScopes
                    .filter((s) => !isCreationScope(s))
                    .map((scope) => {
                      const missing = prerequisites[scope]?.find((s) => !trip.scopes.includes(s));
                      const reason = !requested.includes(scope)
                        ? t('permissions.notRequested')
                        : requiresAdmin(scope) && !trip.isAdmin
                          ? t('permissions.adminOnly')
                          : missing
                            ? t('permissions.needs', { name: t(scopeLabels[missing]) })
                            : null;
                      if (reason)
                        return (
                          <p key={scope} className="py-1 text-xs text-muted-foreground">
                            {t(scopeLabels[scope])} · {reason}
                          </p>
                        );
                      return (
                        <label key={scope} className="flex min-h-11 items-center gap-2 py-1">
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-primary"
                            name={scope + ':' + trip.id}
                            checked={trip.scopes.includes(scope)}
                            onChange={(e) => {
                              const updated = e.target.checked
                                ? [...trip.scopes, scope]
                                : trip.scopes.filter((s) => s !== scope);
                              const next = enabledScopes(updated, trip.allowed);
                              setRemoved(
                                updated
                                  .filter((s) => !next.includes(s))
                                  .map((s) => t(scopeLabels[s]))
                              );
                              setChoices({ ...choices, [trip.id]: next });
                            }}
                          />
                          {t(scopeLabels[scope])}
                        </label>
                      );
                    })}
                </details>
              ))}
              {removed.length > 0 && (
                <p role="status" className="text-sm">
                  {t('permissions.alsoRemoved')} {removed.join(' · ')}
                </p>
              )}
            </>
          )}
        </fieldset>
      )}
      {requested.includes('offline_access') && (
        <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" name="offline_access" />
          {t('offline')}
        </label>
      )}
      <Decisions
        count={selected.length}
        all={all}
        summary={selectionSummary(
          all ? [{ name: '', allowed: requested, scopes: allScopes }] : groups
        )}
      />
    </form>
  );
}
