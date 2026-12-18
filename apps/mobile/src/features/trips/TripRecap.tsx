import { View, Text, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import type { JourneyRecap } from '@travel-budget/companion';
import type { PersonalBudget } from '@travel-budget/contracts';
import { Action, usePalette } from '@/components/ui';
import { formatIcuMessage } from '@/i18n/icu';
import { journeyRecapMessages } from '@/i18n/journeyRecapMessages';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { radius, spacing, typography } from '@/theme/tokens';
import { cardMoney } from './tripCardFormat';
import { Skyline } from './TravelPass';

export function TripRecap({
  id,
  recap: r,
  currency,
  display,
}: {
  id: string;
  recap: JourneyRecap;
  currency: string;
  display?: PersonalBudget['display'];
}) {
  const p = usePalette();
  const { money, locale } = useDisplayFormat(currency);
  const t = journeyRecapMessages[locale];
  const { fontScale } = useWindowDimensions();
  const pending = ['pay', 'receive', 'others'].includes(r.status);
  const amounts = [
    { label: t.paid, value: money(r.paid) },
    { label: t.total, value: money(r.total) },
    ...(r.average === null ? [] : [{ label: t.average, value: money(r.average) }]),
    ...(r.remaining === null
      ? []
      : [
          {
            label: r.remaining < 0 ? t.over : r.remaining > 0 ? t.left : t.even,
            value: money(Math.abs(r.remaining)),
          },
        ]),
  ];
  const group = [
    r.transfers ? formatIcuMessage(locale, t.pending, { count: r.transfers }) : null,
    r.mine && r.mine < r.transfers ? formatIcuMessage(locale, t.mine, { count: r.mine }) : null,
    r.payments ? formatIcuMessage(locale, t.registered, { count: r.payments }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      testID="trip-recap"
      style={{
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: p.border,
        overflow: 'hidden',
        backgroundColor: p.surface,
      }}
    >
      <View style={{ padding: spacing.medium, backgroundColor: '#095247', gap: spacing.tiny }}>
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: 'absolute',
            top: '27%',
            right: 0,
            bottom: 0,
            width: '45%',
            opacity: 0.5,
          }}
        >
          <Skyline />
        </View>
        <Text accessibilityRole="header" style={[typography.label, { color: '#c1f2db' }]}>
          {[
            t.title,
            r.days && formatIcuMessage(locale, t.days, { days: r.days }),
            formatIcuMessage(locale, t.rows, { count: r.expenseCount }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Text style={[typography.body, { color: '#fffdf8', marginTop: spacing.tiny }]}>
          {t.share}
        </Text>
        <Text
          testID="trip-my-spent"
          style={{
            fontSize: 30,
            fontWeight: '700',
            color: '#fffdf8',
            fontVariant: ['tabular-nums'],
          }}
        >
          {money(r.share)}
        </Text>
        {display?.spent != null && (
          <Text style={[typography.label, { color: '#ffda99' }]}>
            ≈ {cardMoney(display.spent, display.currency, locale)}
          </Text>
        )}
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: spacing.compact,
          padding: spacing.medium,
        }}
      >
        {amounts.map((row) => (
          <View
            key={row.label}
            style={{
              flexGrow: 1,
              flexBasis: 128 * fontScale,
              minWidth: 0,
              maxWidth: '100%',
              gap: spacing.tiny,
            }}
          >
            <Text style={[typography.label, { color: p.muted }]}>{row.label}</Text>
            <Text
              style={[
                typography.body,
                { fontWeight: '600', color: p.text, fontVariant: ['tabular-nums'] },
              ]}
            >
              {row.value}
            </Text>
          </View>
        ))}
      </View>
      <View
        style={{
          borderTopWidth: 1,
          borderColor: p.border,
          padding: spacing.medium,
          gap: spacing.small,
        }}
      >
        <Text testID="trip-balance" style={[typography.body, { fontWeight: '700', color: p.text }]}>
          {formatIcuMessage(locale, t[r.status], { amount: money(r.balance) })}
        </Text>
        {!!group && <Text style={[typography.label, { color: p.muted }]}>{group}</Text>}
        {pending && <Text style={[typography.label, { color: p.muted }]}>{t.hint}</Text>}
        <Action
          testID="recap-settlement"
          label={pending ? t.check : t.settlement}
          onPress={() => router.push({ pathname: '/trips/[id]/settlement', params: { id } })}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
          <View style={{ flexGrow: 1, flexBasis: 122 * fontScale, maxWidth: '100%' }}>
            <Action
              secondary
              testID="recap-expenses"
              label={t.expenses}
              onPress={() => router.push({ pathname: '/trips/[id]/expenses', params: { id } })}
            />
          </View>
          <View style={{ flexGrow: 1, flexBasis: 122 * fontScale, maxWidth: '100%' }}>
            <Action
              secondary
              testID="trip-add-expense"
              label={t.newExpense}
              onPress={() => router.push({ pathname: '/trips/[id]/expenses/new', params: { id } })}
            />
          </View>
        </View>
        <Action
          variant="ghost"
          testID="recap-itinerary"
          label={t.history}
          onPress={() => router.push({ pathname: '/trips/[id]/itinerary', params: { id } })}
        />
      </View>
    </View>
  );
}
