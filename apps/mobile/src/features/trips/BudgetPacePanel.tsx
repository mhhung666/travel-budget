import { View } from 'react-native';
import {
  budgetPace,
  usedBudgetPercent,
  type BudgetContext,
  type PersonalBudget,
} from '@travel-budget/contracts';
import { baseCurrency } from '@/api/ledger';
import { Text } from '@/components/Text';
import { Copy, DetailRow, usePalette } from '@/components/ui';
import { Disclosure } from '@/components/Disclosure';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { budgetPaceMessages } from '@/i18n/budgetPaceMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { spacing, typography, radius } from '@/theme/tokens';
import { useTripClock } from './queries';
import { usePersonalBudget } from './usePersonalBudget';
import { cardMoney } from './tripCardFormat';

export function SavedBudgetPace({ context }: { context: BudgetContext }) {
  const now = useTripClock();
  const row = usePersonalBudget(
    {
      tripId: context.tripId,
      currency: baseCurrency(context),
      version: context.revision,
      total: context.progress.total,
      spent: context.progress.totalSpent,
    },
    now
  );
  return row && <BudgetPacePanel row={row} />;
}

export function BudgetPacePanel({
  row,
  compact = false,
}: {
  row: PersonalBudget;
  compact?: boolean;
}) {
  const p = usePalette();
  const f = useDisplayFormat(row.ledger.baseCurrency);
  const t = budgetPaceMessages[f.locale];
  const { status, ratio, calendar, remaining } = budgetPace(row);
  const { display } = row;
  const reference = display?.reference;
  const forecast = calendar?.forecast;
  const estimate = (value: number, currency: string) => '≈ ' + cardMoney(value, currency, f.locale);
  const warning =
    status === 'near'
      ? t.paceNear
      : status === 'used'
        ? t.paceUsed
        : status === 'over'
          ? t.paceOver
          : null;
  const label = [
    ratio === null
      ? null
      : formatIcuMessage(f.locale, t.paceUsage, { percent: usedBudgetPercent(ratio) }),
    calendar
      ? formatIcuMessage(f.locale, t.paceTime, {
          elapsed: calendar.elapsed,
          duration: calendar.duration,
        })
      : null,
  ]
    .filter(Boolean)
    .join('  ·  ');
  if (row.total === null) return null;
  return (
    <View
      testID="budget-pace"
      style={{
        borderTopWidth: 1,
        borderTopColor: p.border,
        paddingTop: spacing.compact,
        gap: spacing.small,
      }}
    >
      {!compact && (
        <>
          <DetailRow testID="budget-today" label={t.paceToday} value={f.money(row.todaySpent)} />
          {calendar?.perDay != null && (
            <DetailRow
              testID="budget-daily"
              label={
                t.paceDaily +
                ' · ' +
                formatIcuMessage(f.locale, calendar.active ? t.paceDays : t.paceBefore, {
                  count: calendar.daysLeft,
                })
              }
              value={f.money(calendar.perDay)}
            />
          )}
        </>
      )}
      {!!warning && (
        <Text
          testID="budget-alert"
          style={[
            typography.label,
            { fontWeight: '700', color: status === 'near' ? p.warning : p.danger },
          ]}
        >
          {warning}
        </Text>
      )}
      {!!label && (
        <Text
          style={[
            typography.label,
            { fontWeight: '600', color: p.ticket, fontVariant: ['tabular-nums'] },
          ]}
        >
          {label}
        </Text>
      )}
      {ratio !== null && (
        <View
          accessible={false}
          style={{
            height: 6,
            backgroundColor: p.border,
            borderRadius: radius.badge,
            marginVertical: spacing.tiny,
          }}
        >
          <View
            style={{
              height: 6,
              borderRadius: radius.badge,
              backgroundColor: status === 'over' ? p.danger : p.ticket,
              width: `${100 * Math.min(1, ratio)}%`,
            }}
          />
          {calendar && (
            <View
              style={{
                position: 'absolute',
                left: `${(calendar.elapsed / calendar.duration) * 100}%`,
                marginLeft: -2,
                top: -3,
                width: 4,
                height: 12,
                borderRadius: 2,
                borderWidth: 1,
                borderColor: p.surface,
                backgroundColor: p.text,
              }}
            />
          )}
        </View>
      )}
      {(forecast != null || display) && (
        <Disclosure title={t.paceTitle} testID="budget-pace-details">
          {forecast != null && (
            <>
              <DetailRow
                testID="budget-projection"
                label={t.paceProjection}
                value={'≈ ' + f.money(forecast)}
              />
              <Copy>{t.paceNote}</Copy>
            </>
          )}
          {display && (
            <>
              {display.spent !== null && (
                <DetailRow
                  testID="budget-historical"
                  label={t.paceHistorical}
                  value={estimate(display.spent, display.currency)}
                />
              )}
              {reference && (
                <>
                  <DetailRow
                    testID="budget-estimate"
                    label={t.paceTotal}
                    value={estimate(reference.total, display.currency)}
                  />
                  <DetailRow
                    testID="budget-left-estimate"
                    label={remaining != null && remaining < 0 ? t.paceExcess : t.paceRemaining}
                    value={estimate(Math.abs(reference.remaining), display.currency)}
                  />
                  <Copy>
                    {formatIcuMessage(f.locale, t.paceRate, {
                      date: reference.date,
                      ledger: row.ledger.baseCurrency,
                    })}
                  </Copy>
                </>
              )}
              {(display.spent === null || !reference) && <Copy>{t.paceUnavailable}</Copy>}
            </>
          )}
        </Disclosure>
      )}
    </View>
  );
}
