'use client';

import { useTranslations } from 'next-intl';
import { Footprints, TrainFront, Bus, Car, ArrowRight } from 'lucide-react';
import type { Connection } from '@travel-budget/contracts';

export function TravelLeg({
  connection,
  pass = false,
}: {
  connection?: Connection;
  pass?: boolean;
}) {
  const t = useTranslations('travelTime');
  if (!connection) return null;
  const { travelTime, departure, previousDay, buffer, overlap, from } = connection;
  const Icon = travelTime
    ? {
        walk: Footprints,
        metro: TrainFront,
        bus: Bus,
        train: TrainFront,
        car: Car,
        other: ArrowRight,
      }[travelTime.mode]
    : ArrowRight;
  return (
    <div
      data-testid="travel-leg"
      className={
        'flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere] ' +
        (pass ? 'px-4 pt-3' : 'py-1')
      }
    >
      {travelTime && (
        <span className="inline-flex items-center gap-1.5 text-[var(--ticket)]">
          <Icon aria-hidden className="size-4 shrink-0" />
          {t(travelTime.mode)} {t('minutes', { minutes: travelTime.minutes })}
        </span>
      )}
      {from && pass && <span>{t('from', { title: from })}</span>}
      {departure && (
        <span>
          {t('depart', { time: previousDay ? t('yesterday', { time: departure }) : departure })}
        </span>
      )}
      {buffer !== null ? (
        <strong className={buffer <= 0 ? 'text-destructive-text' : 'text-[var(--ticket)]'}>
          {buffer === 0
            ? t('noBuffer')
            : t(buffer < 0 ? 'short' : 'buffer', { minutes: Math.abs(buffer) })}
        </strong>
      ) : (
        overlap > 0 && (
          <strong className="text-destructive-text">{t('overlap', { minutes: overlap })}</strong>
        )
      )}
    </div>
  );
}
