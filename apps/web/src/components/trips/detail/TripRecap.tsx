'use client';
import type { JourneyRecap } from '@travel-budget/companion';
import { useLocale, useTranslations } from 'next-intl';
import { Skyline } from '../TravelPass';
import { useLedgerCurrency } from '../space/LedgerCurrency';
import { useBudgetSnapshot } from '../space/TripSpaceContext';
import { formatCurrency } from '@/constants/currencies';
import { ROUTES } from '@/constants/routes';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';

export function TripRecap({
  recap: r,
  code,
  onAdd,
}: {
  recap: JourneyRecap;
  code: string;
  onAdd: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('journeyRecap');
  const trip = useTranslations('trip.context');
  const base = useLedgerCurrency();
  const personal = useBudgetSnapshot();
  const money = (amount: number) => formatCurrency(amount, base, locale);
  const display = personal?.spent === r.share ? personal.display : null;
  const pending = ['pay', 'receive', 'others'].includes(r.status);
  const amounts = [
    { label: t('paid'), value: money(r.paid) },
    { label: t('total'), value: money(r.total) },
    ...(r.average === null ? [] : [{ label: t('average'), value: money(r.average) }]),
    ...(r.remaining === null
      ? []
      : [
          {
            label: t(r.remaining < 0 ? 'over' : r.remaining > 0 ? 'left' : 'even'),
            value: money(Math.abs(r.remaining)),
          },
        ]),
  ];
  const group = [
    r.transfers ? t('pending', { count: r.transfers }) : null,
    r.mine && r.mine < r.transfers ? t('mine', { count: r.mine }) : null,
    r.payments ? t('registered', { count: r.payments }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section
      data-testid="trip-recap"
      aria-label={t('title')}
      className="mt-3 overflow-hidden rounded-xl border bg-background tabular-nums"
    >
      <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="relative isolate flex flex-col justify-center gap-1 bg-gradient-to-br from-[#126555] to-[#063f3a] p-4 text-[#fffdf8]">
          <div className="absolute inset-x-0 bottom-0 top-[27%] -z-10 opacity-50">
            <Skyline />
          </div>
          <h3 className="text-sm font-medium text-[#c1f2db]">
            {[
              t('title'),
              r.days && t('days', { days: r.days }),
              t('rows', { count: r.expenseCount }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </h3>
          <span className="mt-1 text-sm">{t('share')}</span>
          <strong className="text-3xl tracking-tight">{money(r.share)}</strong>
          {display?.spent != null && (
            <span className="text-sm text-[#ffda99]">
              ≈ {formatCurrency(display.spent, display.currency, locale)}
            </span>
          )}
        </div>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] content-center gap-x-4 gap-y-3 p-4 md:grid-cols-2">
          {amounts.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-base font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-dashed px-4 py-3">
        <div className="min-w-0 grow basis-48">
          <p className="font-semibold">{t(r.status, { amount: money(r.balance) })}</p>
          {group && <p className="mt-1 text-sm text-muted-foreground">{group}</p>}
          {pending && <p className="text-xs text-muted-foreground">{t('hint')}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 [&>*]:h-auto [&>*]:min-h-11 [&>*]:whitespace-normal [&>*]:text-center">
          {r.status === 'empty' ? (
            <Button onClick={onAdd}>{t('newExpense')}</Button>
          ) : (
            <Button asChild>
              <Link href={ROUTES.TRIP_SETTLEMENT(code)}>{t(pending ? 'check' : 'settlement')}</Link>
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link href={ROUTES.TRIP_EXPENSES(code)}>{t('expenses')}</Link>
          </Button>
          <Button variant="ghost" asChild>
            <Link href={ROUTES.TRIP_ALBUM(code)}>{trip('viewAlbum')}</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
