'use client';
import { dayHeading } from '@/lib/itineraryDayTitle';
import { activityTimingLabels } from '@/lib/activityTiming';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { getLedgerTripLanding } from '@/actions/tripLanding.actions';
import { fetchWithPublicFallback } from '@/hooks/queries/fetcher';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import type { TripLanding } from '@/types/tripLanding';
import type { ItineraryDay } from '@/types';
import type { PdfLabels } from '@/lib/exporters/itineraryPdfModel';
import { dateForDayNumber, toDateOnly } from '@/lib/itineraryDayTarget';
import { downloadFile, sanitizeBaseName } from '@/lib/download';
import { exportItinerary, type ExportFormat } from '@/lib/exporters';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';

export default function ItineraryExportDialog({
  tripId,
  format,
  tripName,
  days,
  isMember,
  startDate,
  onClose,
}: {
  tripId: string;
  format: ExportFormat | 'pdf';
  tripName: string;
  days: ItineraryDay[];
  isMember: boolean;
  startDate?: string | null;
  onClose: () => void;
}) {
  const isPdf = format === 'pdf';
  const t = useTranslations('export.pdfOptions');
  const exp = useTranslations('export');
  const travel = useTranslations('travelTime');
  const tTime = useTranslations('itinerary.timing');
  const tAct = useTranslations('itinerary.activities');
  const locale = useLocale();
  const authenticated = useAuthenticatedSession();
  const client = useQueryClient();
  const saving = useIsMutating() > 0;
  const [selected, setSelected] = useState(() => days.map((day) => day.id));
  const [notes, setNotes] = useState(true);
  const [activityNotes, setActivityNotes] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState<{ url: string; name: string } | null>(null);
  const worker = useRef<Worker | null>(null);
  const generation = useRef(0);
  const url = useRef<string | null>(null);
  const pending = useRef(false);
  const cancelRender = useRef<(() => void) | null>(null);

  function clearFile() {
    setError('');
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setReady(null);
  }
  useEffect(
    () => () => {
      generation.current++;
      cancelRender.current?.();
      worker.current?.terminate();
      if (url.current) URL.revokeObjectURL(url.current);
    },
    []
  );

  const start = toDateOnly(startDate);
  const allSelected = days.every((day) => selected.includes(day.id));
  const options = {
    dayIds: selected,
    includeNotes: notes,
    includeActivityNotes: activityNotes,
    includeConfirmation: confirmation,
  };
  const timing = activityTimingLabels(tTime);
  const types = {
    sightseeing: tAct('types.sightseeing'),
    food: tAct('types.food'),
    flight: tAct('types.flight'),
    ground_transport: tAct('types.ground_transport'),
    transport: tAct('types.transport'),
    accommodation: tAct('types.accommodation'),
    shopping: tAct('types.shopping'),
    activity: tAct('types.activity'),
    other: tAct('types.other'),
  };

  function downloadText(
    name: string,
    start: string | null | undefined,
    source: ItineraryDay[],
    member: boolean
  ) {
    if (format === 'pdf') return;
    const heading = exp('itinerary.heading');
    const file = exportItinerary(
      source,
      format,
      {
        heading,
        timing,
        travel,
        startDate: toDateOnly(start),
        activityColumn: tTime('activity'),
        startColumn: tTime('csvStart'),
        endColumn: tTime('csvEnd'),
        day: (n) => exp('itinerary.day', { n }),
        columns: {
          day: exp('itinerary.colDay'),
          title: exp('itinerary.colTitle'),
          content: exp('itinerary.colContent'),
          date: exp('itinerary.colDate'),
          dayLocation: exp('itinerary.colDayLocation'),
          type: tAct('typeLabel'),
          location: exp('itinerary.colActivityLocation'),
          travel: exp('itinerary.colTravel'),
          note: tAct('note'),
          confirmation: tAct('confirmationCode'),
        },
        activityTypes: types,
      },
      options,
      member
    );
    downloadFile(`${name}-${heading}`, file);
    onClose();
  }

  const warnAboutNotes = activityNotes && !confirmation && isMember;
  const savingMessage = isPdf ? t('saving') : exp('itinerary.saving');
  async function generate() {
    if (pending.current || !selected.length) return;
    clearFile();
    if (!navigator.onLine && (isPdf || confirmation)) {
      setError(isPdf ? t('offline') : exp('itinerary.offline'));
      return;
    }
    if (client.isMutating()) {
      setError(savingMessage);
      return;
    }
    pending.current = true;
    setBusy(true);
    const run = ++generation.current;
    try {
      // Plain-text exports without codes remain available from the displayed itinerary offline.
      if (!isPdf && !confirmation) return downloadText(tripName, startDate, days, false);
      // Bypass query/landing caches. The endpoint rechecks membership and strips public fields.
      const snapshot = await fetchWithPublicFallback(
        tripId,
        getLedgerTripLanding,
        { path: 'landing', fresh: true },
        null as unknown as TripLanding,
        authenticated
      );
      if (run !== generation.current) return;
      if (!snapshot?.trip || !snapshot.shell || !Array.isArray(snapshot.itinerary))
        throw new Error('EXPORT_READ_FAILED');
      if (client.isMutating()) throw new Error('EXPORT_SAVING');
      const member = isMember && snapshot.shell.role != null;
      if (!isPdf)
        return downloadText(
          snapshot.trip.name,
          snapshot.trip.start_date,
          snapshot.itinerary,
          member
        );
      // Keep text exports usable on a first visit offline. Only PDF needs the Markdown parser.
      const { buildItineraryPdfModel } = await import('@/lib/exporters/itineraryPdfModel');
      if (run !== generation.current) return;
      const labels: PdfLabels = {
        timing,
        travel,
        types,
        heading: exp('itinerary.heading'),
        summary: (days, activities) => t('summary', { days, activities }),
        day: t('day', { n: '{n}' }),
        generated: t('generated'),
        outsideRange: t('outsideRange'),
        confirmation: tAct('confirmationCode'),
        imageOmitted: t('imageOmitted'),
      };
      const model = buildItineraryPdfModel(
        snapshot.trip,
        snapshot.itinerary,
        options,
        member,
        locale,
        labels
      );
      const activeWorker = new Worker(
        new URL('../../lib/exporters/itineraryPdf.worker.ts', import.meta.url)
      );
      worker.current = activeWorker;
      const blob = await new Promise<Blob>((resolve, reject) => {
        const fail = () => reject(new Error('PDF_RENDER_FAILED'));
        const timeout = window.setTimeout(fail, 120_000);
        cancelRender.current = () => {
          window.clearTimeout(timeout);
          fail();
        };
        const finish = () => {
          window.clearTimeout(timeout);
          cancelRender.current = null;
        };
        activeWorker.onmessage = (event: MessageEvent<{ blob?: Blob; error?: boolean }>) => {
          finish();
          if (event.data.blob instanceof Blob) resolve(event.data.blob);
          else reject(new Error('PDF_RENDER_FAILED'));
        };
        activeWorker.onerror = () => {
          finish();
          fail();
        };
        activeWorker.onmessageerror = () => {
          finish();
          fail();
        };
        activeWorker.postMessage({
          model,
          fontUrl: new URL('/fonts/TravelCJK-Regular.ttf', window.location.origin).href,
        });
      });
      if (run !== generation.current) return;
      url.current = URL.createObjectURL(blob);
      setReady({ url: url.current, name: `${sanitizeBaseName(snapshot.trip.name)}-itinerary.pdf` });
    } catch (cause) {
      if (run !== generation.current) return;
      const reason = cause instanceof Error ? cause.message : '';
      if (reason === 'EXPORT_SELECTION_CHANGED') setError(t('selectionChanged'));
      else if (reason === 'EXPORT_SAVING') setError(savingMessage);
      else setError(isPdf ? t('failed') : exp('itinerary.failed'));
    } finally {
      if (run === generation.current) {
        cancelRender.current?.();
        worker.current?.terminate();
        worker.current = null;
        cancelRender.current = null;
        pending.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] gap-3 overflow-y-auto rounded-xl p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>
            {isPdf ? t('title') : exp('itinerary.textTitle', { format: exp(format) })}
          </DialogTitle>
          <DialogDescription>
            {isPdf ? t('description') : exp('itinerary.textDescription')}
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="font-medium">{t('range')}</legend>
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              ref={(node) => {
                if (node) node.indeterminate = !!selected.length && !allSelected;
              }}
              checked={allSelected}
              onChange={(event) => {
                clearFile();
                setSelected(event.target.checked ? days.map((day) => day.id) : []);
              }}
            />
            {t('allDays')}
            <span aria-hidden className="ml-auto font-mono text-xs text-muted-foreground">
              {selected.length} / {days.length}
            </span>
          </label>
          <div className="max-h-[min(30dvh,13.875rem)] divide-y overflow-y-auto rounded-lg border">
            {days.map((day) => (
              <label
                key={day.id}
                className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-muted"
              >
                <input
                  className="size-4 shrink-0 accent-primary"
                  type="checkbox"
                  checked={selected.includes(day.id)}
                  onChange={(event) => {
                    clearFile();
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, day.id]
                        : current.filter((id) => id !== day.id)
                    );
                  }}
                />
                <span className="min-w-0 break-words">
                  {dayHeading(
                    t('day', { n: day.day_number }),
                    day.title,
                    start ? dateForDayNumber(start, day.day_number) : null
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend className="mb-1 font-medium">{t('contents')}</legend>
          {[
            { label: t('includeNotes'), checked: notes, set: setNotes },
            { label: t('includeActivityNotes'), checked: activityNotes, set: setActivityNotes },
            ...(isMember
              ? [{ label: t('includeConfirmation'), checked: confirmation, set: setConfirmation }]
              : []),
          ].map(({ label, checked, set }) => (
            <label key={label} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                className="size-4 accent-primary"
                type="checkbox"
                checked={checked}
                onChange={(event) => {
                  clearFile();
                  set(event.target.checked);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <p
          className={
            warnAboutNotes ? 'text-sm font-medium text-warning' : 'text-sm text-muted-foreground'
          }
          aria-live="polite"
        >
          {warnAboutNotes ? t('sensitive') : t('privacy')}
        </p>
        {saving && (
          <p role="status" className="text-sm">
            {savingMessage}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div role="status" aria-live="polite" className="text-sm empty:hidden">
          {busy && isPdf ? t('generating') : ready ? t('ready') : ''}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t('close')}
          </Button>
          {ready ? (
            <>
              <Button asChild variant="outline">
                <a href={ready.url} target="_blank" rel="noopener noreferrer">
                  {t('open')}
                </a>
              </Button>
              <Button asChild>
                <a href={ready.url} download={ready.name}>
                  {t('download')}
                </a>
              </Button>
            </>
          ) : (
            <Button
              disabled={busy || saving || selected.length === 0}
              onClick={() => void generate()}
            >
              {isPdf ? t('generate') : exp('itinerary.download')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
