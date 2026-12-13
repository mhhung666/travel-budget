'use client';

import { requiresAdmin, prerequisites, scopeLabels, type TripScope } from '@/lib/mcp/access';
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
  requested,
  decide,
}: {
  trips: { id: string; name: string; isAdmin?: boolean; startDate?: string }[];
  requested: string[];
  decide: (data: FormData) => Promise<void>;
}) {
  const t = useTranslations('assistants');
  const [all, setAll] = useState(false);
  const [choices, setChoices] = useState<Record<string, TripScope[]>>({});
  const [selected, setSelected] = useState<string[]>([]);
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
                        !requested.includes(scope) ||
                        (requiresAdmin(scope) && !trip.isAdmin) ||
                        (requires && !choicesForTrip.includes(requires))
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
                              const enabled = (s: TripScope): boolean =>
                                updated.includes(s) &&
                                (!prerequisites[s] || enabled(prerequisites[s]));
                              setChoices({ ...choices, [trip.id]: updated.filter(enabled) });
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
