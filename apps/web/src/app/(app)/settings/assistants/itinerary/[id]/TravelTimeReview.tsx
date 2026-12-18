import type { TravelTime } from '@travel-budget/contracts';
import { useTranslations } from 'next-intl';

export function TravelTimeReview({
  previous,
  estimate,
}: {
  previous?: TravelTime;
  estimate?: TravelTime | null;
}) {
  const t = useTranslations('travelTime');
  const assistants = useTranslations('assistants');
  if (estimate === undefined) return null;
  const describe = (value: TravelTime) =>
    t(value.mode) + ' ' + t('minutes', { minutes: value.minutes });
  return (
    <p className="text-sm tabular-nums">
      {t('heading')} · {previous && describe(previous) + ' → '}
      {estimate ? describe(estimate) : assistants('unset')}
    </p>
  );
}
