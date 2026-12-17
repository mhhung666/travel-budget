import { View } from 'react-native';
import type { SpendingQuery, SpendingSummary } from '@travel-budget/contracts';
import { Text } from '@/components/Text';
import { TravelIcon } from '@/components/TravelIcon';
import { Card, Copy, Notice, usePalette } from '@/components/ui';
import { spacing, radius, typography } from '@/theme/tokens';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { displayLocales } from '@/i18n/format';
import { spendingMessages } from '@/i18n/spendingMessages';
import { formatIcuMessage } from '@/i18n/icu';

export function SpendingSummaryCard({
  summary: s,
  range,
}: {
  summary: SpendingSummary;
  range: SpendingQuery;
}) {
  const p = usePalette();
  const f = useDisplayFormat(s.displayCurrency),
    { locale } = f;
  const t = spendingMessages[locale];
  const amount = (value: number, estimate = s.estimated) =>
    (estimate ? '≈ ' : '') + f.currency(value, s.displayCurrency);
  const partial = s.status !== 'complete';
  const prior = s.comparison;
  const delta =
    prior && prior.totalAmount > 0 && s.totalAmount !== null
      ? s.totalAmount / prior.totalAmount - 1
      : 0;
  const percent = new Intl.NumberFormat(displayLocales[locale], {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(Math.abs(delta));
  const dates = (start: string, end: string) =>
    formatIcuMessage(locale, t.periodDates, { start: f.date(start), end: f.date(end) });
  const metrics = [
    ...(s.averagePerTrip !== null && s.tripCount
      ? [{ label: t.avgTrip, value: amount(s.averagePerTrip) }]
      : []),
    ...(s.averagePerDay !== null
      ? [
          {
            label: t.dayAverage,
            value: amount(s.averagePerDay),
            hint: formatIcuMessage(locale, t.spendingDays, { count: s.spendingDays ?? 0 }),
          },
        ]
      : []),
    { label: t.countTrips, value: String(s.tripCount) },
    { label: t.countExpenses, value: String(s.totalExpenses) },
  ];
  return (
    <>
      <Card testID="stats-summary" style={{ padding: 0, overflow: 'hidden' }}>
        <View
          style={{
            backgroundColor: p.ticket,
            padding: spacing.medium,
            gap: spacing.small,
            borderTopLeftRadius: radius.card,
            borderTopRightRadius: radius.card,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.small,
              flexWrap: 'wrap',
            }}
          >
            <TravelIcon name="stats" size={24} color={p.onTicket} />
            <Text
              style={{
                ...typography.body,
                color: p.onTicket,
                fontWeight: '600',
                flexGrow: 1,
                flexShrink: 1,
              }}
            >
              {partial ? t.subtotal : t.myShare}
            </Text>
            <Text
              style={{
                ...typography.label,
                color: p.onTicket,
                fontWeight: '600',
                letterSpacing: 1,
              }}
            >
              {s.displayCurrency}
            </Text>
          </View>
          <Text
            testID="stats-total"
            style={{
              ...typography.amount,
              fontWeight: '700',
              color: p.onTicket,
              fontVariant: ['tabular-nums'],
            }}
          >
            {s.totalAmount === null ? t.waiting : amount(s.totalAmount)}
          </Text>
          <Text style={{ ...typography.label, color: p.onTicket }}>
            {range.startDate && range.endDate ? dates(range.startDate, range.endDate) : t.all}
          </Text>
          {prior && !partial && (
            <>
              <Text style={{ ...typography.body, color: p.onTicket, fontWeight: '600' }}>
                {delta === 0
                  ? t.unchanged
                  : formatIcuMessage(locale, delta > 0 ? t.changeUp : t.changeDown, {
                      value: Math.abs(delta) < 0.0005 ? '<0.1%' : percent,
                    })}
              </Text>
              <Text style={{ ...typography.label, color: p.onTicket }}>
                {formatIcuMessage(locale, t.lastYearShare, {
                  amount: amount(prior.totalAmount, prior.estimated),
                })}{' '}
                · {dates(prior.startDate, prior.endDate)}
              </Text>
            </>
          )}
        </View>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: spacing.medium,
            paddingHorizontal: spacing.medium,
            paddingBottom: spacing.medium,
          }}
        >
          {metrics.map((metric) => (
            <View key={metric.label} style={{ flexBasis: 120, flexGrow: 1, gap: spacing.tiny }}>
              <Text style={{ ...typography.label, color: p.muted }}>{metric.label}</Text>
              <Text
                style={{
                  ...typography.section,
                  color: p.text,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {metric.value}
              </Text>
              {'hint' in metric && (
                <Text style={{ ...typography.meta, color: p.muted }}>{metric.hint}</Text>
              )}
            </View>
          ))}
        </View>
      </Card>
      {s.estimated && <Copy>{t.estimated}</Copy>}
      {partial && (
        <Notice tone="warning">
          {formatIcuMessage(locale, t.pending, {
            included: s.includedCount,
            total: s.totalExpenses,
          })}
        </Notice>
      )}
    </>
  );
}
