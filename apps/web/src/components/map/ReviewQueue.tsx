'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { confirmMapPlaces } from '@/actions/mapPlace.actions';
import { Button } from '@/components/ui/button';
import { tripKeys } from '@/hooks/queries/keys';
import { discardTripLanding } from '@/hooks/queries/landingBootstrap';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useToast } from '@/hooks/use-toast';
import { label, type ReviewGroup } from '@/lib/places/footprints';
import type { ConfirmMapPlacesInput } from '@/lib/validation';
import { cn } from '@/lib/utils';
import type { TripWithMembers } from '@/types';
import { dayLabel, kindMessage, TripLink } from './FootprintDetails';
import { countryCodeToFlag } from './country';

interface QueueProps {
  groups: ReviewGroup[];
  count: number;
  trips: TripWithMembers[];
  selectedKeys: string[];
  onSelect: (keys: string[]) => void;
  hovered?: string;
  onHover: (key?: string) => void;
}

function ConfirmButton({
  trip,
  selections,
  busy,
  setBusy,
  clear,
}: {
  trip: TripWithMembers;
  selections: ConfirmMapPlacesInput['selections'];
  busy: boolean;
  setBusy: (busy: boolean) => void;
  clear: () => void;
}) {
  const t = useTranslations('map');
  const online = useOnlineStatus();
  const client = useQueryClient();
  const { toast } = useToast();
  const [error, setError] = useState<'reviewChanged' | 'reviewFailed'>();
  async function submit() {
    if (busy || !online || !selections.length) return;
    setBusy(true);
    setError(undefined);
    try {
      const response = await confirmMapPlaces({ tripId: trip.id, selections });
      if (response.success) {
        clear();
        toast({ title: t('reviewDone', { count: response.data.confirmed }) });
      } else {
        setError(response.code === 'CONFLICT' ? 'reviewChanged' : 'reviewFailed');
      }
    } catch {
      setError('reviewFailed');
    } finally {
      // Re-read after an unknown result too. Never resend a batch automatically.
      const keys: (readonly unknown[])[] = [
        tripKeys.list,
        tripKeys.visitedPlaces,
        tripKeys.mapPhotos,
      ];
      for (const route of new Set([trip.id, trip.hash_code])) {
        discardTripLanding(client, route);
        keys.push(tripKeys.detail(route), tripKeys.itinerary(route));
      }
      await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
      setBusy(false);
    }
  }
  return (
    <div className="min-w-0 flex-1 basis-28 space-y-1 py-1">
      <Button
        type="button"
        className="h-auto min-h-11 w-full whitespace-normal px-2"
        onClick={submit}
        disabled={busy || !online || !selections.length}
      >
        {t('confirmPlaces', { count: selections.length })}
      </Button>
      {!online && <p className="text-xs text-muted-foreground">{t('reviewOffline')}</p>}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t(error)}
        </p>
      )}
    </div>
  );
}

function TripReview({
  trip,
  groups,
  selectedKeys,
  hovered,
  onHover,
  onSelect,
}: Omit<QueueProps, 'trips' | 'count'> & { trip: TripWithMembers }) {
  const t = useTranslations('map');
  const locale = useLocale();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const editable = trip.role === 'admin';
  const options = (group: ReviewGroup) =>
    group.items.every((i) => i.target) ? (group.items[0].info?.choices ?? []) : [];
  const simple = groups.filter((g) => options(g).length === 1);
  const all = simple.every((g) => chosen[g.key]);
  const selections = groups.flatMap((group) => {
    const placeId = chosen[group.key];
    if (!placeId || !options(group).some((p) => p.id === placeId)) return [];
    return group.items.map((item) => ({
      target: item.target!,
      fingerprint: item.info!.fingerprint,
      placeId,
    }));
  });
  const confirm = editable && groups.some((g) => options(g).length > 0) && (
    <ConfirmButton
      trip={trip}
      selections={selections}
      busy={busy}
      setBusy={setBusy}
      clear={() => {
        setChosen({});
        onSelect([]);
      }}
    />
  );
  return (
    <li className="space-y-1 pb-2">
      <TripLink trip={trip} />
      {editable && simple.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-2">
          <button
            type="button"
            disabled={busy}
            className="min-h-11 min-w-0 flex-1 basis-28 text-left text-xs font-semibold text-primary"
            onClick={() => {
              const next = { ...chosen };
              for (const group of simple) next[group.key] = all ? '' : options(group)[0].id;
              setChosen(next);
            }}
          >
            {t(all ? 'deselectSaved' : 'selectSaved')}
          </button>
          {confirm}
        </div>
      )}
      <ul className="divide-y">
        {groups.map((group) => {
          const { key, name, items, pin } = group;
          const { info, reason } = items[0];
          const active = selectedKeys.includes(key);
          const choices = options(group);
          const title = name || t('unnamed');
          const sources = new Set(
            items.map((item) =>
              [
                item.source === 'destination'
                  ? t('mainDestination')
                  : item.dayNumber
                    ? dayLabel(t, item.dayNumber)
                    : '',
                item.source === 'activity' && t('activityPin'),
              ]
                .filter(Boolean)
                .join(' · ')
            )
          );
          const choose = (id: string) => setChosen({ ...chosen, [key]: id });
          return (
            <li key={key} className="space-y-1 py-2 text-xs leading-relaxed">
              {pin ? (
                <button
                  type="button"
                  data-active={active}
                  aria-pressed={active}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left hover:bg-accent',
                    active && 'bg-primary/10',
                    hovered === key && 'ring-1 ring-primary'
                  )}
                  onClick={() => onSelect(active && selectedKeys.length === 1 ? [] : [key])}
                  onMouseEnter={() => onHover(key)}
                  onMouseLeave={() => onHover()}
                  onFocus={() => onHover(key)}
                  onBlur={() => onHover()}
                >
                  <MapPin className="size-4 shrink-0 text-warning" aria-hidden />
                  <span>
                    <span className="block font-medium">{title}</span>
                    <span className="text-muted-foreground">
                      {countryCodeToFlag(info?.countryCode)} {pin.lat.toFixed(4)},{' '}
                      {pin.lon.toFixed(4)}
                    </span>
                  </span>
                </button>
              ) : (
                <span className="font-medium">{title}</span>
              )}
              <p className="text-muted-foreground">
                {[
                  items.length > 1 && t('pickCount', { count: items.length }),
                  ...sources,
                  info?.type && t(kindMessage[info.type]),
                  t(
                    reason === 'conflict' || reason === 'invalid'
                      ? 'reviewConflict'
                      : reason === 'ambiguous'
                        ? 'reviewAmbiguous'
                        : 'reviewUnknown'
                  ),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {editable && choices.length === 1 && (
                <label className="flex min-h-11 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={busy}
                    className="size-4 shrink-0 accent-primary"
                    checked={!!chosen[key]}
                    onChange={(e) => choose(e.target.checked ? choices[0].id : '')}
                  />
                  {t('keepPick', {
                    name: label(choices[0], locale),
                    type: t(kindMessage[choices[0].type]),
                  })}
                </label>
              )}
              {editable && choices.length > 1 && (
                <select
                  className="min-h-11 w-full min-w-0 rounded-lg border bg-background px-1 text-sm"
                  aria-label={t('chooseMatch', { name: title })}
                  disabled={busy}
                  value={chosen[key] ?? ''}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">{t('skipPlace')}</option>
                  {choices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {[
                        label(p, locale),
                        t(kindMessage[p.type]),
                        p.admin1 && label(p.admin1, locale),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </option>
                  ))}
                </select>
              )}
              {editable && !choices.length && <p>{t('correctAtSource')}</p>}
            </li>
          );
        })}
      </ul>
      {simple.length <= 1 && confirm}
    </li>
  );
}

export function ReviewQueue({ groups, count, trips, ...selection }: QueueProps) {
  const t = useTranslations('map');
  const details = useRef<HTMLDetailsElement>(null);
  const active = groups.some((g) => selection.selectedKeys.includes(g.key));
  useLayoutEffect(() => {
    if (active && details.current) details.current.open = true;
  }, [active, selection.selectedKeys]);
  const byTrip = new Map<string, ReviewGroup[]>();
  for (const group of groups) {
    const list = byTrip.get(group.tripId) ?? [];
    list.push(group);
    byTrip.set(group.tripId, list);
  }
  return (
    <details id="map-review" ref={details} className="rounded-xl border px-3 text-sm">
      <summary className="min-h-11 cursor-pointer content-center font-medium focus-visible:ring-2 focus-visible:ring-ring">
        {t('reviewCount', { count })}
      </summary>
      <p className="mb-2 text-xs leading-relaxed text-muted-foreground">{t('reviewHint')}</p>
      <ul className="divide-y">
        {[...byTrip].map(([id, entries]) => {
          const trip = trips.find((tr) => tr.id === id)!;
          // A refresh or filter may change which occurrences a checkbox covers.
          const version = entries
            .flatMap((g) => g.items.map((i) => g.key + '/' + i.target))
            .sort()
            .join('|');
          return <TripReview key={version} trip={trip} groups={entries} {...selection} />;
        })}
      </ul>
    </details>
  );
}
