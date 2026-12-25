import { useLocale, useTranslations } from 'next-intl';
import { intlLocale } from '@/lib/relativeTime';
import type { ActivitySummary } from '@/lib/mcp/activitySummaries';

export function AssistantActivitySummary({ summary }: { summary?: ActivitySummary }) {
  const t = useTranslations('assistants.activity');
  const locale = useLocale();
  if (!summary) return null;
  const { title, amount, currency, count } = summary;
  const money =
    amount !== undefined &&
    currency &&
    currency +
      ' ' +
      new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(amount);
  return (
    <p className="mt-1 line-clamp-2 text-sm font-medium [overflow-wrap:anywhere] tabular-nums">
      {[money, title].filter(Boolean).join(' · ') || t('changeCount', { count })}
    </p>
  );
}
