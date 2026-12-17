import { router } from 'expo-router';
import type { ActivityLink } from '@travel-budget/contracts';
import { Disclosure } from '@/components/Disclosure';
import { Action, Chip, Copy, DetailRow, Notice, Section } from '@/components/ui';
import { useItinerary } from '@/features/itinerary/queries';
import { isAccessDenied } from '@/features/auth/errorMessage';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { activityExpenseMessages } from '@/i18n/activityExpenseMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { useOnline } from '@/providers/useOnline';

interface Props {
  tripId: string;
  activityId?: string;
  selection?: ActivityLink | null;
  onSelect?: (link: ActivityLink | null | undefined) => void;
  disabled?: boolean;
  visit?: boolean;
}

// Resolve the stable ID against the current member itinerary. A new choice also pins
// its day until confirmation, so a concurrent move cannot silently change the target.
export function ExpenseActivity({
  tripId,
  activityId,
  selection,
  onSelect,
  disabled,
  visit,
}: Props) {
  const query = useItinerary(tripId, { refreshOnMount: !!visit || !!onSelect });
  const online = useOnline();
  const locale = useAppLocale();
  const t = useMessages();
  const copy = activityExpenseMessages[locale];
  if (isAccessDenied(query.error)) return null;
  if (query.isError)
    return (
      <Action
        label={t.retry + ' · ' + copy.linkLabel}
        disabled={!online || query.isFetching}
        variant="secondary"
        onPress={() => void query.refresh()}
      />
    );
  if (!query.data) return <Copy>{t.loading}</Copy>;
  const days = query.data.days.filter((day) => day.activities.length);
  const selected = selection === undefined ? activityId : selection?.activityId;
  const day = days.find(
    (d) => (!selection || d.id === selection.dayId) && d.activities.some((a) => a.id === selected)
  );
  const activity = day?.activities.find((a) => a.id === selected);
  const label =
    day && activity
      ? formatIcuMessage(locale, copy.activityOption, {
          day: day.dayNumber,
          title: [activity.time, activity.title].filter(Boolean).join(' '),
        })
      : selected
        ? copy.linkUnavailable
        : copy.noActivity;
  if (visit)
    return activity ? (
      <Action
        testID="expense-view-activity"
        variant="secondary"
        label={copy.viewActivity + ' · ' + label}
        onPress={() =>
          router.push({
            pathname: '/trips/[id]/itinerary',
            params: { id: tripId, activityId: activity.id },
          })
        }
      />
    ) : null;
  if (!onSelect) return <DetailRow label={copy.linkLabel} value={label} />;
  if (!days.length && !selected && !activityId) return null;
  return (
    <Section title={copy.linkLabel}>
      {selected && !activity && <Notice tone="warning">{copy.linkUnavailable}</Notice>}
      <Disclosure title={label} testID="expense-activity-picker">
        <Copy>{copy.linkHint}</Copy>
        <Chip
          testID="expense-activity-none"
          label={copy.noActivity}
          selected={!selected}
          disabled={disabled}
          onPress={() => onSelect(activityId ? null : undefined)}
        />
        {days.map((d) => (
          <Disclosure
            key={d.id}
            testID={'expense-activity-day-' + d.id}
            title={formatIcuMessage(locale, copy.activityOption, {
              day: d.dayNumber,
              title: d.title || d.date || String(d.dayNumber),
            })}
          >
            {d.activities.map((a) => (
              <Chip
                key={a.id}
                testID={'expense-activity-' + a.id}
                label={[a.time, a.title].filter(Boolean).join(' ')}
                selected={activity?.id === a.id}
                disabled={disabled}
                onPress={() =>
                  onSelect(a.id === activityId ? undefined : { dayId: d.id, activityId: a.id })
                }
              />
            ))}
          </Disclosure>
        ))}
      </Disclosure>
    </Section>
  );
}
