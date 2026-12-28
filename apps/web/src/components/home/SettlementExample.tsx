import { demoJourney, initialDemo } from '@travel-budget/companion';
import { Ticket } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { SettlementTransfer } from '@/components/settlement/SettlementTransfer';
import { formatCurrency } from '@/constants/currencies';

/** Use the same two-ticket purchase and default split as the interactive guest demo. */
export function SettlementExample() {
  const t = useTranslations('home.example');
  const journey = useTranslations('journeyDemo');
  const locale = useLocale();
  const { amount, share } = demoJourney(initialDemo, journey('from'), journey('title'));
  return (
    <figure
      className="mt-7 grid min-w-0 self-start rounded-2xl border border-primary/20 bg-card shadow-sm sm:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:mt-9"
      aria-labelledby="settlement-example"
    >
      <figcaption className="flex min-w-0 flex-col justify-center gap-2 rounded-t-2xl border-b border-dashed border-primary/25 bg-primary/[0.055] p-[min(1.5rem,5vw)] sm:rounded-l-2xl sm:rounded-tr-none sm:border-b-0 sm:border-r">
        <span className="flex items-center gap-2 text-sm font-semibold text-[var(--ticket)]">
          <Ticket aria-hidden className="size-5 shrink-0" />
          {t('label')}
        </span>
        <span id="settlement-example" className="text-lg font-bold">
          {t('title')}
        </span>
        <span className="text-sm leading-relaxed text-muted-foreground">
          {t('purchase', { amount: formatCurrency(amount, 'JPY', locale) })}
        </span>
      </figcaption>
      <div className="min-w-0 self-center p-[min(1.25rem,4vw)] text-center">
        <p className="mb-1 text-xs font-medium text-muted-foreground">{t('transfer')}</p>
        <SettlementTransfer
          transaction={{ from: t('companion'), to: t('you'), amount: amount - share }}
          currency="JPY"
        />
      </div>
    </figure>
  );
}
