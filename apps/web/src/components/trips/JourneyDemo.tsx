'use client';

import { useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Ticket } from 'lucide-react';
import {
  demoJourney,
  demoNext,
  demoReducer,
  demoSteps,
  initialDemo,
} from '@travel-budget/companion';
import { ResponsiveFormSheet } from '@/components/common/ResponsiveFormSheet';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/constants/currencies';
import { TravelPass } from './TravelPass';
import { TravelLeg } from './TravelLeg';

type Props = { member?: boolean; disabled?: boolean; onFinish: () => void };

export function JourneyDemo({ member, disabled, onFinish }: Props) {
  const t = useTranslations('journeyDemo');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const finishing = useRef(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        ref={trigger}
        disabled={disabled}
        className="h-auto min-h-12 max-w-full gap-2 whitespace-normal rounded-xl text-[var(--ticket)] [overflow-wrap:anywhere]"
        aria-haspopup="dialog"
        data-testid="demo-start"
        onClick={() => {
          finishing.current = false;
          setOpen(true);
        }}
      >
        <Ticket className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 text-balance">{t(member ? 'try' : 'start')}</span>
      </Button>
      {open && (
        <SampleTrip
          member={member}
          disabled={disabled}
          close={() => setOpen(false)}
          restore={() => {
            if (!finishing.current) trigger.current?.focus();
          }}
          onFinish={() => {
            finishing.current = true;
            setOpen(false);
            onFinish();
          }}
        />
      )}
    </>
  );
}

function SampleTrip({
  member,
  disabled,
  onFinish,
  close,
  restore,
}: Props & { close: () => void; restore: () => void }) {
  const t = useTranslations('journeyDemo');
  const travel = useTranslations('travelTime');
  const locale = useLocale();
  const [state, dispatch] = useReducer(demoReducer, initialDemo);
  const { step } = state;
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'nearest' });
  }, [step]);
  const preview = demoJourney(state, t('from'), t('title'));
  const money = (amount: number) => formatCurrency(amount, 'JPY', locale);
  const controls = 'h-auto min-h-12 whitespace-normal rounded-xl [overflow-wrap:anywhere]';
  const choice = (value: 'metro' | 'walk' | 'two' | 'solo') => {
    const transport = value === 'metro' || value === 'walk';
    const selected = value === (transport ? state.mode : state.split);
    return (
      <Button
        key={value}
        type="button"
        variant={selected ? 'default' : 'outline'}
        aria-pressed={selected}
        data-testid={'demo-' + value}
        onClick={() => dispatch(value)}
        className={controls + ' min-w-0 flex-1 basis-28'}
      >
        {selected && <Check className="size-4 shrink-0" aria-hidden />}
        {transport ? travel(value) : t(value)}
      </Button>
    );
  };
  const row = (label: string, value: ReactNode) => (
    <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
  return (
    <ResponsiveFormSheet
      open
      title={t('sample', { step: step + 1 })}
      description={t('notice')}
      onOpenChange={(value) => {
        if (!value) close();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        heading.current?.focus({ preventScroll: true });
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        restore();
      }}
      footer={
        <div className="flex w-full flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            className={controls}
            onClick={() => (step === 0 ? close() : dispatch('back'))}
          >
            {t(step === 0 ? 'exit' : 'back')}
          </Button>
          <Button
            type="button"
            className={controls + ' min-w-0 flex-1 basis-32'}
            data-testid="demo-next"
            disabled={step === 3 && disabled}
            onClick={() => (step === 3 ? onFinish() : dispatch('next'))}
          >
            {step === 3 ? t(member ? 'create' : 'register') : t(demoNext[step])}
          </Button>
        </div>
      }
    >
      <div key={step} className="space-y-4 [overflow-wrap:anywhere]">
        <div className="flex gap-1.5" aria-hidden>
          {demoSteps.map((name, i) => (
            <div
              key={name}
              className={
                'h-1 flex-1 rounded-full ' + (i <= step ? 'bg-[var(--ticket)]' : 'bg-muted')
              }
            />
          ))}
        </div>
        <h3 className="text-xl font-semibold" tabIndex={-1} ref={heading}>
          {t(demoSteps[step])}
        </h3>
        {step === 0 && (
          <>
            <p>{t('tip')}</p>
            <TravelPass
              title={t('title')}
              value={preview.time}
              label={t('label')}
              leg={
                <div aria-live="polite" aria-atomic>
                  <TravelLeg pass connection={preview.connection} />
                </div>
              }
            >
              {choice('metro')}
              {choice('walk')}
            </TravelPass>
          </>
        )}
        {step === 1 && (
          <>
            <div className="overflow-hidden rounded-2xl border bg-card text-center">
              <div className="bg-[#095247] px-4 py-5 text-[#fffdf8]">
                <Ticket aria-hidden className="mx-auto mb-2 size-7 text-[#ffcf85]" />
                <p className="text-xl font-semibold">{t('title')}</p>
                <p>
                  {t('label')} · {preview.time}
                </p>
              </div>
              <div className="border-t-2 border-dashed px-3 py-6">
                <strong className="text-3xl tabular-nums tracking-wider">{preview.code}</strong>
                <p className="mt-2 text-sm text-muted-foreground">{t('invalid')}</p>
              </div>
            </div>
            <p>{t('ticketTip')}</p>
          </>
        )}
        {step === 2 && (
          <>
            <dl>{row(t('paid'), money(preview.amount))}</dl>
            <div className="flex flex-wrap gap-3">
              {choice('two')}
              {choice('solo')}
            </div>
            <dl className="divide-y rounded-2xl bg-muted/60 px-4" aria-live="polite" aria-atomic>
              {row(t('share'), money(preview.share))}
              {row(t('remaining'), money(preview.remaining))}
            </dl>
          </>
        )}
        {step === 3 && (
          <>
            <div className="rounded-2xl bg-[#095247] p-5 text-[#fffdf8]">
              <p>{t('daily')}</p>
              <strong className="mt-1 block text-4xl tabular-nums">{money(preview.perDay)}</strong>
              <p className="mt-2 text-sm text-[#c1f2db]">
                {t('before', { amount: money(preview.before) })}
              </p>
            </div>
            <dl className="divide-y">
              {row(t('today'), money(preview.today))}
              {row(t('remaining'), money(preview.remaining))}
            </dl>
            <Button
              type="button"
              variant="outline"
              className={controls + ' w-full'}
              onClick={() => dispatch('reset')}
            >
              {t('reset')}
            </Button>
          </>
        )}
        <p className="text-sm text-muted-foreground">{t('notice')}</p>
      </div>
    </ResponsiveFormSheet>
  );
}
