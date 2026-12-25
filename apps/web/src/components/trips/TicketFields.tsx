'use client';

import { useTranslations } from 'next-intl';
import {
  flightStatuses,
  isBookingTerm,
  ticketFieldsFor,
  ticketKinds,
  ticketInputSchema,
  ticketFieldValid,
  type TicketField,
  type TicketFields,
  type TicketKind,
} from '@travel-budget/contracts';
import { parseAirports, parseFlightNo } from '@travel-budget/companion';
import { Input } from '@/components/ui/input';
import type { ActivityDraft } from '@/lib/activityDraft';

const selectStyle = 'min-h-11 w-full min-w-0 rounded-md border bg-background px-2 text-base';
const clockFields: TicketField[] = [
  'checkIn',
  'checkOut',
  'departure',
  'arrival',
  'railDeparture',
  'railArrival',
  'reservationTime',
];
const numericFields: TicketField[] = [
  'durationMinutes',
  'journeyMinutes',
  'partySize',
  'ticketCount',
];
const examples: Partial<Record<TicketField, string>> = {
  flightNumber: 'CX489',
  from: 'TPE',
  to: 'HKG',
  durationMinutes: '135',
  journeyMinutes: '95',
  ticketCount: '2',
  partySize: '4',
  entrySlot: '14:00–14:30',
};

export function TicketFieldInput({
  kind,
  field,
  value,
  onChange,
  name,
  disabled,
}: {
  kind: TicketKind;
  field: TicketField;
  value: string;
  onChange: (value: string) => void;
  name?: string;
  disabled?: boolean;
}) {
  const t = useTranslations('ticketDetails');
  const invalid = !!value && !ticketFieldValid(kind, field, value);
  const props = {
    name,
    value,
    disabled,
    'aria-label': t('field_' + field),
    'aria-invalid': invalid,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      onChange(event.target.value),
  };
  if (field === 'status')
    return (
      <select {...props} className={selectStyle}>
        <option value="">{t('blank')}</option>
        {flightStatuses.map((status) => (
          <option value={status} key={status}>
            {t('status_' + status)}
          </option>
        ))}
      </select>
    );
  const type =
    field === 'estimatedDeparture' || field === 'estimatedArrival'
      ? 'datetime-local'
      : clockFields.includes(field)
        ? 'time'
        : 'text';
  return (
    <>
      <Input
        {...props}
        type={type}
        autoComplete="off"
        maxLength={240}
        placeholder={examples[field]}
        inputMode={numericFields.includes(field) ? 'numeric' : undefined}
        className="h-11 min-w-0 bg-background text-base"
      />
      {invalid && <span className="text-xs text-destructive-text">{t('invalid')}</span>}
    </>
  );
}

export function TicketFieldsEditor({
  activity,
  onChange,
}: {
  activity: ActivityDraft;
  onChange: (fields: Partial<ActivityDraft>) => void;
}) {
  const t = useTranslations('ticketDetails');
  const details = activity.ticketDetails;
  const kind = details?.kind;
  const choose = (next: string) => {
    const selected = ticketKinds.find((k) => k === next);
    if (!selected) return onChange({ ticketDetails: null });
    const fields: TicketFields = {};
    if (selected === 'flight') {
      const route = parseAirports(activity.title);
      const number = parseFlightNo(activity.title);
      if (route) Object.assign(fields, route);
      if (number) fields.flightNumber = number.flightNo;
    }
    onChange({ ticketDetails: { kind: selected, fields } });
  };
  return (
    <details className="rounded-xl border bg-background px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
        {t('details')}
        {kind && ' · ' + t(kind)}
        {details && !ticketInputSchema.safeParse(details).success && (
          <span className="ml-2 text-xs text-destructive-text">
            {t(Object.keys(details.fields).length ? 'invalid' : 'required')}
          </span>
        )}
      </summary>
      <div className="grid gap-3 pb-3 text-sm">
        <label className="grid gap-1">
          {t('kind')}
          <select
            value={kind ?? ''}
            className={selectStyle}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{t('none')}</option>
            {ticketKinds.map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
        {activity.id && details !== undefined && (
          <p className="text-xs text-muted-foreground">{t('clearHint')}</p>
        )}
        {kind && details && (
          <>
            <p className="text-xs text-muted-foreground">{t('help')}</p>
            {[false, true].map((terms) => (
              <fieldset key={String(terms)} className="grid min-w-0 gap-3 sm:grid-cols-2">
                <legend className="mb-2 font-semibold">{t(terms ? 'terms' : 'publicInfo')}</legend>
                {ticketFieldsFor(kind)
                  .filter((key) => isBookingTerm(kind, key) === terms)
                  .map((key) => (
                    <label className="grid min-w-0 content-start gap-1" key={key}>
                      {t('field_' + key)}
                      <TicketFieldInput
                        kind={kind}
                        field={key}
                        value={details.fields[key] ?? ''}
                        onChange={(value) => {
                          const fields = { ...details.fields };
                          if (value) fields[key] = value;
                          else delete fields[key];
                          onChange({ ticketDetails: { kind, fields } });
                        }}
                      />
                    </label>
                  ))}
              </fieldset>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
