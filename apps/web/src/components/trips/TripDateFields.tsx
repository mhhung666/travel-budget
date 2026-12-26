'use client';

import { useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { dayNumberForDate, isCalendarDate } from '@/lib/itineraryDayTarget';
import { cn } from '@/lib/utils';

type TripDateKey = 'start_date' | 'end_date';

// Keep incomplete input editable. Only validated date-only values leave the form.
function parseDate(raw: string) {
  const text = raw.trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1/$2/$3');
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(text);
  if (!match || match[1] === '0000') return '';
  const month = match[2].padStart(2, '0');
  const day = match[3].padStart(2, '0');
  const iso = `${match[1]}-${month}-${day}`;
  return isCalendarDate(iso) ? iso : '';
}

export function readTripDates({ start_date, end_date }: Record<TripDateKey, string>) {
  const start = parseDate(start_date);
  const end = parseDate(end_date);
  const reversed = !!(start && end && end < start);
  const invalidStart = !!start_date.trim() && !start;
  const invalidEnd = !!end_date.trim() && !end;
  return {
    start: { raw: start_date, iso: start, invalid: invalidStart },
    end: { raw: end_date, iso: end, invalid: invalidEnd },
    reversed,
    errorId: invalidStart
      ? 'start_date-hint'
      : invalidEnd || reversed
        ? 'end_date-hint'
        : undefined,
  };
}

type Dates = ReturnType<typeof readTripDates>;

function DateField({
  id,
  value,
  orderError,
  onChange,
}: {
  id: TripDateKey;
  value: Dates['start'];
  orderError?: string;
  onChange: (id: TripDateKey, raw: string) => void;
}) {
  const t = useTranslations('trips.create');
  const label = t(id === 'start_date' ? 'startDate' : 'endDate');
  const picker = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const incomplete = value.invalid && editing && value.raw.replace(/[/-]/g, '').length < 8;
  const error = orderError || (value.invalid && !incomplete && t('dateInvalid'));
  const hintId = id + '-hint';

  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="YYYY/MM/DD"
          value={value.raw.replaceAll('-', '/')}
          onChange={(e) => onChange(id, e.target.value)}
          onFocus={() => setEditing(true)}
          onBlur={() => {
            setEditing(false);
            if (value.iso && value.raw !== value.iso) onChange(id, value.iso);
          }}
          aria-invalid={!!error}
          aria-describedby={hintId}
          className={cn(
            'min-w-0 pl-[10px] pr-[48px] tabular-nums',
            error && 'border-destructive focus-visible:ring-destructive'
          )}
        />
        {/* Only the calendar popup uses the platform locale. No native range
            constraint can intercept submit with a browser-language error. */}
        <input
          ref={picker}
          type="date"
          value={value.iso}
          onChange={(e) => onChange(id, e.target.value)}
          aria-hidden
          tabIndex={-1}
          className="pointer-events-none absolute bottom-0 right-0 size-px opacity-0"
        />
        <button
          type="button"
          aria-label={t('openCalendar', { field: label })}
          className="absolute inset-y-0 right-0 flex w-[44px] items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          onClick={() => {
            const input = picker.current;
            if (!input) return;
            try {
              if (input.showPicker) input.showPicker();
              else input.click();
            } catch {
              // Embedded browsers can disallow native pickers. Keep keyboard entry usable.
              document.getElementById(id)?.focus();
            }
          }}
        >
          <CalendarDays aria-hidden className="size-5 max-w-7" />
        </button>
      </div>
      <p
        id={hintId}
        role={error ? 'alert' : undefined}
        className={cn(
          'text-sm',
          error ? 'text-destructive-text' : incomplete ? 'text-muted-foreground' : 'sr-only'
        )}
      >
        {error || t('dateFormat')}
      </p>
    </div>
  );
}

export function TripDateFields({
  dates: { start, end, reversed },
  onChange,
}: {
  dates: Dates;
  onChange: (id: TripDateKey, raw: string) => void;
}) {
  const t = useTranslations('trips.create');
  return (
    <div className="space-y-2">
      <div className="paired-fields">
        <DateField id="start_date" value={start} onChange={onChange} />
        <DateField
          id="end_date"
          value={end}
          onChange={onChange}
          orderError={
            reversed ? t('dateOrder', { date: start.iso.replaceAll('-', '/') }) : undefined
          }
        />
      </div>
      {start.iso && end.iso && !reversed && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('tripLength', { days: dayNumberForDate(start.iso, end.iso) })}
        </p>
      )}
    </div>
  );
}
