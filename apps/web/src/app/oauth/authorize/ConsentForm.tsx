'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

function Decisions({ count }: { count: number }) {
  const { pending } = useFormStatus();
  const t = useTranslations('assistants');
  return (
    <div className="mt-5 flex flex-wrap justify-end gap-3">
      <Button type="submit" name="decision" value="deny" variant="outline" disabled={pending}>
        {t('deny')}
      </Button>
      <Button type="submit" name="decision" value="allow" disabled={!count || pending}>
        {t('allow', { count })}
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
  const [itineraries, setItineraries] = useState<string[]>([]);
  const [budgets, setBudgets] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <form action={decide}>
      <fieldset className="space-y-2">
        <legend className="mb-3 font-medium">{t('select')}</legend>
        {!trips.length && <p role="status">{t('noTrips')}</p>}
        {trips.map((trip) => {
          const checked = selected.includes(trip.id);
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
                    if (!e.target.checked)
                      setItineraries(itineraries.filter((id) => id !== trip.id));
                    if (!e.target.checked) setBudgets(budgets.filter((id) => id !== trip.id));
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
                  {requested.includes('itinerary:read') && (
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        name={'itinerary:read:' + trip.id}
                        checked={itineraries.includes(trip.id)}
                        onChange={(e) =>
                          setItineraries(
                            e.target.checked
                              ? [...itineraries, trip.id]
                              : itineraries.filter((id) => id !== trip.id)
                          )
                        }
                      />
                      {t('itinerary')}
                    </label>
                  )}
                  {trip.isAdmin &&
                    requested.includes('itinerary:draft') &&
                    itineraries.includes(trip.id) && (
                      <label className="flex min-h-11 items-center gap-2 py-1 pl-6">
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-primary"
                          name={'itinerary:draft:' + trip.id}
                        />
                        {t('itineraryDraft')}
                      </label>
                    )}
                  {requested.includes('budget:read') && (
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        name={'budget:read:' + trip.id}
                        checked={budgets.includes(trip.id)}
                        onChange={(e) =>
                          setBudgets(
                            e.target.checked
                              ? [...budgets, trip.id]
                              : budgets.filter((id) => id !== trip.id)
                          )
                        }
                      />
                      {t('budget')}
                    </label>
                  )}
                  {requested.includes('budget:draft') && budgets.includes(trip.id) && (
                    <label className="flex min-h-11 items-center gap-2 py-1 pl-6">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-primary"
                        name={'budget:draft:' + trip.id}
                      />
                      {t('draft')}
                    </label>
                  )}
                </fieldset>
              )}
            </div>
          );
        })}
      </fieldset>
      {requested.includes('offline_access') && (
        <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" name="offline_access" />
          {t('offline')}
        </label>
      )}
      <Decisions count={selected.length} />
    </form>
  );
}
