import { expenseCategories, TRAVEL_MODES, type TravelTime } from '@travel-budget/contracts';
import { ArrowRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ActivityChange } from '@/lib/mcp/activityChanges';

// Only the ledger's generated references have this format. Names, notes and
// itinerary edits can contain the same characters and must be left intact.
function ledgerReference(
  text: string,
  activity: boolean,
  day: (n: number) => string,
  unknown: string
) {
  if (activity) {
    const match = /^Day (\d+) · ([\s\S]+) · [a-f0-9]{6}$/i.exec(text);
    return match ? day(Number(match[1])) + ' · ' + match[2] : text;
  }
  return text.replace(
    /(^|, )(?:Day (\d+)(?= · |, |$)|[a-f0-9]{6}(?=, |$))/g,
    (_, separator: string, n?: string) => separator + (n ? day(Number(n)) : unknown)
  );
}

// Render only the authorized change list. Never pass the journal or undo payload
// into a client component, including when a newer field cannot be translated.
export function AssistantActivityChanges({
  changes,
  source,
}: {
  changes: ActivityChange[];
  source: string;
}) {
  const t = useTranslations('assistants');
  const itinerary = useTranslations('itinerary');
  const travel = useTranslations('travelTime');
  const category = useTranslations('category');
  const format = useFormatter();
  const unknown = t('activity.unavailableValue');
  const categoryName = (code: string) =>
    expenseCategories.some((c) => c === code) ? category(code) : unknown;
  const day = (dayNumber: number) => itinerary('dayLabel', { dayNumber });
  const activityType = (type: string) => {
    const key = 'activities.types.' + type;
    return /^[a-z_]+$/.test(type) && itinerary.has(key) ? itinerary(key) : unknown;
  };
  const estimate = ({ mode, minutes }: TravelTime) =>
    ' · ' +
    (TRAVEL_MODES.includes(mode) ? travel(mode) : travel('other')) +
    ' ' +
    travel('minutes', { minutes });

  if (!changes.length)
    return <p className="mt-5 rounded-xl bg-muted p-4 text-sm">{t('activity.noDetails')}</p>;

  return (
    <section className="mt-5 divide-y overflow-hidden rounded-2xl border bg-card">
      <div
        aria-hidden
        className="hidden grid-cols-2 gap-8 bg-muted/60 px-4 py-3 text-sm font-medium sm:grid"
      >
        <span>{t('activity.before')}</span>
        <span>{t('activity.after')}</span>
      </div>
      {changes.map((change, i) => {
        const {
          before,
          after,
          label,
          unit,
          beforeType,
          afterType,
          beforeTravelTime,
          afterTravelTime,
          summaryOnly,
        } = change;
        const field = change.field.replace(/_([a-z])/g, (_, letter: string) =>
          letter.toUpperCase()
        );
        const key = 'activity.fields.' + field;
        if (!/^[a-zA-Z]+$/.test(field) || !t.has(key)) {
          return (
            <p key={i} className="p-4 text-sm text-muted-foreground">
              {t('activity.otherChange')}
            </p>
          );
        }

        const checklistStatus =
          field === 'checklistItem' &&
          label &&
          ((before === '✓' && after === '○') || (before === '○' && after === '✓'));
        const render = (value: ActivityChange['before']) => {
          if (value === null || value === '') return '—';
          if (field === 'notePinned')
            return value === 1 ? t('note.pinnedOn') : value === 0 ? t('note.pinnedOff') : unknown;
          if (checklistStatus)
            return t(value === '✓' ? 'activity.itemComplete' : 'activity.itemIncomplete');
          if (typeof value === 'number')
            return (
              (unit ? unit + ' ' : '') +
              format.number(value, { maximumFractionDigits: field === 'rate' ? 12 : 2 })
            );
          if (field === 'category') return categoryName(value);
          if (source === 'ledger' && (field === 'itineraryDays' || field === 'activity'))
            return ledgerReference(value, field === 'activity', day, unknown);
          return value;
        };
        const oldValue = render(before);
        const newValue = render(after);
        const sameName =
          source === 'ledger' && field === 'activity' && before !== after && oldValue === newValue;
        return (
          <div key={i} className="p-4">
            <h2 className="[overflow-wrap:anywhere] text-sm font-medium">
              {sameName ? t('activity.sameNamedActivity') : t(key)}
              {label ? ' · ' + (field === 'categoryBudget' ? categoryName(label) : label) : ''}
            </h2>
            {!summaryOnly && (
              <dl className="mt-2 grid gap-2 text-sm tabular-nums sm:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] sm:items-center">
                <div className={before == null || before === '' ? 'hidden sm:block' : undefined}>
                  <dt className="text-xs text-muted-foreground sm:sr-only">
                    {t('activity.before')}
                  </dt>
                  <dd className="whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
                    {oldValue}
                    {beforeType && ' · ' + activityType(beforeType)}
                    {beforeTravelTime && estimate(beforeTravelTime)}
                  </dd>
                </div>
                <ArrowRight aria-hidden className="hidden size-4 text-muted-foreground sm:block" />
                <div>
                  <dt className="text-xs text-muted-foreground sm:sr-only">
                    {t('activity.after')}
                  </dt>
                  <dd className="font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {newValue}
                    {afterType && ' · ' + activityType(afterType)}
                    {afterTravelTime && estimate(afterTravelTime)}
                  </dd>
                </div>
              </dl>
            )}
          </div>
        );
      })}
    </section>
  );
}
