import { baseCurrency } from '@/api/ledger';
import { useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import type { Trip } from '@/api/contracts';
import type { PersonalBudget } from '@travel-budget/contracts';
import { budgetPaceMessages } from '@/i18n/budgetPaceMessages';
import { Metric, usePalette } from '@/components/ui';
import { formatDate } from '@/i18n/format';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import type { AppLocale, Messages } from '@/i18n/messages';
import { useMessages } from '@/i18n/useMessages';
import { spacing, typography } from '@/theme/tokens';
import { cardMoney } from './tripCardFormat';

/** Date-only values stay literal; a missing endpoint must not look like a complete range. */
export function tripDates(
  trip: Pick<Trip, 'startDate' | 'endDate'>,
  t: Messages,
  locale: AppLocale = 'en'
) {
  if (!trip.startDate && !trip.endDate) return t.unscheduled;
  if (trip.startDate && trip.endDate)
    return `${formatDate(trip.startDate, locale)} — ${formatDate(trip.endDate, locale)}`;
  return `${t.startDate}: ${trip.startDate ? formatDate(trip.startDate, locale) : t.notSet} · ${t.endDate}: ${trip.endDate ? formatDate(trip.endDate, locale) : t.notSet}`;
}

export function TripMetadata({ trip, destination = false }: { trip: Trip; destination?: boolean }) {
  const t = useMessages(baseCurrency(trip));
  const p = usePalette();
  const { locale } = useDisplayFormat(baseCurrency(trip));
  return (
    <View style={{ gap: spacing.tiny }}>
      <Text style={[typography.label, { color: p.muted }]}>{tripDates(trip, t, locale)}</Text>
      <Text style={[typography.label, { color: p.muted }]}>
        {destination && trip.destination ? `${trip.destination} · ` : ''}
        {t.memberCount}: {trip.memberCount}
      </Text>
    </View>
  );
}

/** Both amounts are backend values. Zero balance says nothing about a trip being settled. */
export function TripFinancialSummary({
  trip,
  compact = false,
  display,
}: {
  trip: Pick<Trip, 'mySpent' | 'myBalance' | 'ledger'>;
  compact?: boolean;
  display?: PersonalBudget['display'];
}) {
  const t = useMessages(baseCurrency(trip));
  const { money, locale } = useDisplayFormat(baseCurrency(trip));
  const p = usePalette();
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const columns = !compact && (width - spacing.small) / fontScale >= 320;
  const Row = compact ? CompactAmount : Metric;
  return (
    <View
      testID="trip-financial-summary"
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      style={{ flexDirection: columns ? 'row' : 'column', gap: spacing.small }}
    >
      <View style={columns ? { flex: 1, minWidth: 0 } : undefined}>
        <Row
          testID={compact ? undefined : 'trip-my-spent'}
          label={t.mySpent}
          value={money(trip.mySpent)}
        >
          {!compact && display?.spent != null && (
            <Text
              testID="trip-my-estimate"
              accessibilityLabel={
                budgetPaceMessages[locale].paceHistorical +
                ' ≈ ' +
                cardMoney(display.spent, display.currency, locale)
              }
              style={[typography.label, { color: p.ticket, fontVariant: ['tabular-nums'] }]}
            >
              ≈ {cardMoney(display.spent, display.currency, locale)}
            </Text>
          )}
        </Row>
      </View>
      <View style={columns ? { flex: 1, minWidth: 0 } : undefined}>
        <Row
          testID={compact ? undefined : 'trip-balance'}
          label={trip.myBalance === 0 ? t.balanced : trip.myBalance > 0 ? t.receivable : t.payable}
          value={money(Math.abs(trip.myBalance))}
        />
      </View>
    </View>
  );
}

/** Short labels and amounts share a line where they fit, and wrap without truncating. */
function CompactAmount({ label, value }: { label: string; value: string }) {
  const p = usePalette();
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        gap: spacing.small,
      }}
    >
      <Text style={[typography.label, { color: p.muted, flexShrink: 1 }]}>{label}</Text>
      <Text
        style={[
          typography.body,
          { color: p.text, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1 },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}
