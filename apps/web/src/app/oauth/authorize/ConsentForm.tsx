'use client';

import type { UpgradeOffer } from '@/lib/mcp/oauth/grants';
import {
  requiresAcknowledgement,
  requiresAdmin,
  isCreationScope,
  prerequisites,
  scopeLabels,
  type TripScope,
} from '@/lib/mcp/access';
import { enabledScopes } from '@/lib/mcp/permissions';
import { PermissionFields } from '@/components/settings/AssistantPermissions';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

function Decisions({ count, all }: { count: number; all: boolean }) {
  const { pending } = useFormStatus();
  const t = useTranslations('assistants');
  return (
    <div className="mt-5 flex flex-wrap justify-end gap-3">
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
            setChoices({});
            setSelected([]);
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
        <PermissionFields allowed={requested} />
      ) : (
        <fieldset className="space-y-2">
          <legend className="mb-3 font-medium">{t('select')}</legend>
          {!trips.length && <p role="status">{t('noTrips')}</p>}
          {trips.map((trip) => {
            const checked = selected.includes(trip.id);
            const choicesForTrip = choices[trip.id] ?? [];
            return (
              <div
                key={trip.id}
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
                      <span className="block text-xs text-muted-foreground">{trip.startDate}</span>
                    )}
                  </span>
                </label>
                {checked && (
                  <fieldset className="ml-8 border-t text-sm">
                    <legend className="sr-only">{trip.name}</legend>
                    {(Object.keys(scopeLabels) as TripScope[]).map((scope) => {
                      const requires = prerequisites[scope];
                      if (
                        isCreationScope(scope) ||
                        !requested.includes(scope) ||
                        (requiresAdmin(scope) && !trip.isAdmin) ||
                        requires?.some((s) => !choicesForTrip.includes(s))
                      )
                        return null;
                      return (
                        <label
                          key={scope}
                          className={
                            'flex min-h-11 items-center gap-2 py-1 ' + (requires ? 'pl-5' : '')
                          }
                        >
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-primary"
                            name={scope + ':' + trip.id}
                            checked={choicesForTrip.includes(scope)}
                            onChange={(e) => {
                              const updated = e.target.checked
                                ? [...choicesForTrip, scope]
                                : choicesForTrip.filter((s) => s !== scope);
                              // Clear transitive dependencies as well (members -> settlement -> repayment).
                              setChoices({ ...choices, [trip.id]: enabledScopes(updated) });
                            }}
                          />
                          {t(scopeLabels[scope])}
                        </label>
                      );
                    })}
                  </fieldset>
                )}
              </div>
            );
          })}
        </fieldset>
      )}
      {requested.includes('offline_access') && (
        <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" name="offline_access" />
          {t('offline')}
        </label>
      )}
      <Decisions count={selected.length} all={all} />
    </form>
  );
}
