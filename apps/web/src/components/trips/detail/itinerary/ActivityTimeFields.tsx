'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MAX_ITINERARY_END_DAY_OFFSET } from '@travel-budget/contracts';
import { activityTimingLabels, activityTimingText } from '@/lib/activityTiming';
import { dateForDayNumber, dayDiff, isCalendarDate } from '@/lib/itineraryDayTarget';
import type { ActivityType } from '@/types';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';

type TimeIssue = 'confirm' | 'invalid' | null;
type Value = { time: string; endTime: string; endDayOffset: number | null; type: ActivityType };
export default function ActivityTimeFields({
  value,
  onChange,
  date,
  dayNumber = 1,
  endDate,
  startDate,
  onTimeIssueChange,
  supported = true,
  compact = false,
}: {
  value: Value;
  onChange: (fields: Partial<Pick<Value, 'time' | 'endTime' | 'endDayOffset'>>) => void;
  date?: string | null;
  dayNumber?: number;
  endDate?: string | null;
  startDate?: string | null;
  onTimeIssueChange?: (issueId: string | undefined) => void;
  supported?: boolean;
  compact?: boolean;
}) {
  const t = useTranslations('itinerary.timing');
  const id = useId();
  const [other, setOther] = useState(false);
  const [issue, setIssue] = useState<TimeIssue>(null);
  const invalid = issue === 'invalid';
  const confirming = issue === 'confirm';
  const [custom, setCustom] = useState('');
  const mode =
    other || (value.endDayOffset !== null && ![0, 1].includes(value.endDayOffset))
      ? 'other'
      : value.endDayOffset === null
        ? 'unknown'
        : String(value.endDayOffset);
  // The quick form still exposes overnight and non-standard end dates.
  const earlierEnd = !!value.time && !!value.endTime && value.endTime < value.time;
  const showEndDay = !confirming && (!compact || mode !== '0' || earlierEnd);
  const text = activityTimingText(
    {
      time: value.time || null,
      end_time: value.endTime || null,
      end_day_offset: value.endDayOffset,
      type: value.type,
    },
    dayNumber,
    date,
    activityTimingLabels(t)
  );
  const validate = (next: TimeIssue) => {
    setIssue(next);
    onTimeIssueChange?.(next ? `${id}-${next}` : undefined);
  };
  const changeClock = (field: 'time' | 'endTime', clock: string) => {
    // A title-only edit must preserve explicit same-day flights and legacy
    // unknown dates. A clock edit must not clear an invalid custom date.
    const next = { ...value, [field]: clock };
    if (!invalid) {
      const ask =
        supported && !next.endDayOffset && next.time && next.endTime && next.endTime < next.time;
      validate(ask ? 'confirm' : null);
    }
    onChange({ [field]: clock });
  };
  const choose = (next: string) => {
    validate(confirming && next === 'other' ? 'invalid' : null);
    setOther(next === 'other');
    if (next !== 'other') onChange({ endDayOffset: next === 'unknown' ? null : Number(next) });
    else {
      if (confirming) {
        setCustom('');
        return;
      }
      onChange({ endDayOffset: value.endDayOffset ?? 0 });
      setCustom(
        date
          ? dateForDayNumber(date, (value.endDayOffset ?? 0) + 1)
          : String(dayNumber + (value.endDayOffset ?? 0))
      );
    }
  };
  return (
    <div className="space-y-3">
      <div className="paired-fields">
        {(['time', 'endTime'] as const).map((field) => (
          <div key={field} className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-${field}`}>
              {t(field === 'time' ? 'startTime' : 'endTime')}
            </Label>
            <Input
              id={`${id}-${field}`}
              type="time"
              className="min-h-11 min-w-0 max-w-full"
              value={value[field]}
              aria-describedby={confirming ? `${id}-confirm` : undefined}
              onChange={(e) => changeClock(field, e.target.value)}
            />
          </div>
        ))}
      </div>
      {confirming && (
        <div className="space-y-2 rounded-xl border bg-muted/50 p-3">
          <p id={`${id}-confirm`} role="status" className="text-sm font-medium">
            {t('earlierEnd')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="h-auto min-h-11 grow whitespace-normal"
              onClick={() => choose('1')}
            >
              {t('suggestNextDay')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 grow whitespace-normal"
              onClick={() => choose('0')}
            >
              {t('keepSameDay')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 grow whitespace-normal"
              onClick={() => choose('other')}
            >
              {t(date ? 'otherDate' : 'otherDay')}
            </Button>
          </div>
        </div>
      )}
      {showEndDay && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-ends`}>{t('endsOn')}</Label>
          <Select value={mode} disabled={!supported} onValueChange={choose}>
            <SelectTrigger id={`${id}-ends`} className="min-w-0">
              <SelectValue>
                {text.endDate && (mode === '0' || mode === '1')
                  ? t(mode === '0' ? 'sameDay' : 'nextDay') + ' · ' + text.endDate
                  : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">{t('sameDay')}</SelectItem>
              <SelectItem value="1">{t('nextDay')}</SelectItem>
              <SelectItem value="other">{t(date ? 'otherDate' : 'otherDay')}</SelectItem>
              <SelectItem value="unknown">
                {t(earlierEnd || text.unconfirmed ? 'unconfirmed' : 'noEndDate')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      {showEndDay && mode === 'other' && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-custom`}>{t(date ? 'endDate' : 'endDay')}</Label>
          <Input
            id={`${id}-custom`}
            className="min-h-11 min-w-0 max-w-full"
            type={date ? 'date' : 'number'}
            step={date ? undefined : 1}
            disabled={!supported}
            value={
              other ? custom : date ? (text.endDate ?? '') : dayNumber + (value.endDayOffset ?? 0)
            }
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-invalid` : undefined}
            onChange={(e) => {
              const raw = e.target.value;
              setOther(true);
              setCustom(raw);
              const offset = date
                ? isCalendarDate(raw)
                  ? dayDiff(date, raw)
                  : NaN
                : raw.trim()
                  ? Number(raw) - dayNumber
                  : NaN;
              const valid =
                Number.isInteger(offset) && Math.abs(offset) <= MAX_ITINERARY_END_DAY_OFFSET;
              validate(valid ? null : 'invalid');
              if (valid) onChange({ endDayOffset: offset });
            }}
          />
          {invalid && (
            <p id={`${id}-invalid`} role="alert" className="text-sm text-destructive">
              {t('invalidDate')}
            </p>
          )}
        </div>
      )}
      {!supported && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('unsupported')}
        </p>
      )}
      {showEndDay && !invalid && (
        <p className="break-words text-sm text-muted-foreground" aria-live="polite">
          {text.summary}
        </p>
      )}
      {supported && !issue && earlierEnd && value.endDayOffset === null && (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 whitespace-normal"
          onClick={() => {
            choose('1');
          }}
        >
          {t('suggestNextDay')}
        </Button>
      )}
      {!issue &&
        date &&
        text.endDate &&
        (text.endDate < (startDate ?? dateForDayNumber(date, 2 - dayNumber)) ||
          (!!endDate && text.endDate > endDate)) && (
          <p className="text-sm text-muted-foreground">{t('outsideRange')}</p>
        )}
    </div>
  );
}
