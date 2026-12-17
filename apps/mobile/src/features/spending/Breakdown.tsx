import { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { SpendingQuery, SpendingSummary } from '@travel-budget/contracts';
import { Text } from '@/components/Text';
import { Action, Chip, Section, Card, Copy, Icon, usePalette } from '@/components/ui';
import { TravelIcon } from '@/components/TravelIcon';
import { categoryLabel } from '@/features/expenses/rows';
import { useMessages } from '@/i18n/useMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { spendingMessages } from '@/i18n/spendingMessages';
import { spacing, sizing, typography, radius } from '@/theme/tokens';
import type { SpendingFilter, SpendingSource } from './queries';
import { SpendingDetails } from './SpendingDetails';

type Row = {
  filter: SpendingFilter;
  id: string;
  name: string;
  category?: SpendingFilter['category'];
  total: number;
  count: number;
};
type Dimension = 'categories' | 'items' | 'trips' | 'trends';

export function Breakdown(props: {
  source: SpendingSource;
  summary: SpendingSummary;
  range: SpendingQuery;
  invalidate: () => void;
}) {
  const { summary: s } = props;
  const common = useMessages();
  const p = usePalette();
  const f = useDisplayFormat(s.displayCurrency);
  const t = spendingMessages[f.locale];
  const [dimension, select] = useState<Dimension>('categories');
  const [opened, open] = useState<string>();
  const [periodCount, extend] = useState(12);
  const complete = s.status === 'complete';
  const periods = s.periods.filter((row) => row.count > 0);
  const groups: Record<Dimension, Row[]> = {
    categories: s.categories.map((row) => ({
      ...row,
      id: row.category,
      name: categoryLabel(row.category, common),
      filter: { category: row.category },
    })),
    trips: s.trips.map((row) => ({
      ...row,
      id: row.tripId,
      name: row.tripName,
      filter: { tripId: row.tripId },
    })),
    items: s.items.map((row) => ({
      ...row,
      id: row.itemId,
      name: row.description + ' · ' + categoryLabel(row.category, common),
      filter: { itemId: row.itemId },
    })),
    trends: periods.slice(-periodCount).map((row) => {
      const start =
        props.range.startDate && row.startDate < props.range.startDate
          ? props.range.startDate
          : row.startDate;
      const end =
        props.range.endDate && row.endDate > props.range.endDate
          ? props.range.endDate
          : row.endDate;
      const name =
        start === end
          ? f.date(start)
          : formatIcuMessage(f.locale, t.periodDates, { start: f.date(start), end: f.date(end) });
      return {
        id: row.startDate,
        name,
        total: row.amount,
        count: row.count,
        filter: { periodStart: start, periodEnd: end },
      };
    }),
  };
  const value = (row: Row) => (complete ? row.total : row.count);
  const rows = groups[dimension];
  if (!complete && dimension !== 'trends') rows.sort((a, b) => b.count - a.count);
  const max = rows.reduce((highest, row) => Math.max(highest, value(row)), 0);
  const toggle = (id: string) => open(opened === id ? undefined : id);
  return (
    <Section title={t.overview}>
      <Action
        secondary
        label={t.allDetails}
        expanded={opened === 'all'}
        testID="stats-details"
        onPress={() => toggle('all')}
      />
      {opened === 'all' && <SpendingDetails {...props} filter={{}} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
        {(['categories', 'items', 'trips', 'trends'] as const)
          .filter((key) => groups[key].length || (key === 'trends' && s.periodsTruncated))
          .map((key) => (
            <Chip
              key={key}
              testID={'stats-group-' + key}
              selected={dimension === key}
              label={key === 'items' ? t.dimensionItem : t[key]}
              onPress={() => {
                select(key);
                open(undefined);
              }}
            />
          ))}
      </View>
      {dimension === 'trips' && s.tripCount > 20 && <Copy>{t.topTrips}</Copy>}
      {dimension === 'items' && <Copy>{t.itemHint}</Copy>}
      {dimension === 'trends' && (
        <>
          <Copy>{t.periods}</Copy>
          {s.periodsTruncated && <Copy>{t.clipped}</Copy>}
          {periods.length > periodCount && (
            <Action secondary label={t.morePeriods} onPress={() => extend((n) => n + 12)} />
          )}
        </>
      )}
      <Card>
        {rows.map((row) => {
          const expanded = opened === row.id;
          const amount = complete
            ? (s.estimated ? '≈ ' : '') + f.currency(row.total, s.displayCurrency)
            : '';
          const count = formatIcuMessage(f.locale, t.number, { count: row.count });
          const size = max ? value(row) / max : 0;
          return (
            <View key={row.id} style={{ gap: spacing.small }}>
              <Pressable
                testID={'stats-row-' + row.id}
                accessibilityRole="button"
                accessibilityLabel={[row.name, count, amount].filter(Boolean).join(', ')}
                accessibilityState={{ expanded }}
                onPress={() => toggle(row.id)}
                style={({ pressed }) => ({
                  minHeight: sizing.touch,
                  padding: spacing.small,
                  borderRadius: radius.control,
                  backgroundColor: pressed || expanded ? p.selected : p.surface,
                  gap: spacing.small,
                })}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: spacing.small,
                  }}
                >
                  {row.category && (
                    <TravelIcon
                      name={row.category}
                      color={p.ticket}
                      size={25}
                      tint={p.travelGold}
                    />
                  )}
                  <View style={{ flexBasis: 120, flexGrow: 1, flexShrink: 1 }}>
                    <Text style={{ ...typography.body, fontWeight: '600', color: p.text }}>
                      {row.name}
                    </Text>
                    <Text style={{ ...typography.label, color: p.muted }}>{count}</Text>
                  </View>
                  {!!amount && (
                    <Text
                      style={{
                        ...typography.body,
                        fontWeight: '600',
                        color: p.text,
                        flexShrink: 1,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {amount}
                    </Text>
                  )}
                  <View style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}>
                    <Icon name="chevron-right" color={p.muted} />
                  </View>
                </View>
                <View
                  accessible={false}
                  style={{ height: 6, backgroundColor: p.border, borderRadius: radius.badge }}
                >
                  <View
                    style={{
                      height: 6,
                      width: `${size * 100}%`,
                      backgroundColor: p.ticket,
                      borderRadius: radius.badge,
                    }}
                  />
                </View>
              </Pressable>
              {expanded && <SpendingDetails {...props} filter={row.filter} />}
            </View>
          );
        })}
      </Card>
    </Section>
  );
}
