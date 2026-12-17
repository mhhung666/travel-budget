import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { SpendingQuery, SpendingSummary } from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import { Text } from '@/components/Text';
import { Action, Copy, Notice, usePalette } from '@/components/ui';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { categoryLabel } from '@/features/expenses/rows';
import { formatIcuMessage } from '@/i18n/icu';
import { spendingMessages } from '@/i18n/spendingMessages';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { useMessages } from '@/i18n/useMessages';
import { spacing, sizing, typography } from '@/theme/tokens';
import {
  pageOptions,
  uniqueSpendingRows,
  type SpendingFilter,
  type SpendingSource,
} from './queries';

export function SpendingDetails({
  source,
  summary,
  range,
  filter,
  invalidate,
}: {
  source: SpendingSource;
  summary: SpendingSummary;
  range: SpendingQuery;
  filter: SpendingFilter;
  invalidate: () => void;
}) {
  const p = usePalette();
  const common = useMessages();
  const f = useDisplayFormat(summary.displayCurrency);
  const t = spendingMessages[f.locale];
  const query = useInfiniteQuery(pageOptions(source, range, summary, filter));
  const obsolete =
    isAccessDenied(query.error) ||
    (query.error instanceof ApiError && [400, 409].includes(query.error.status));
  useEffect(() => {
    if (obsolete) invalidate();
  }, [obsolete, invalidate]);
  if (obsolete) return null;
  if (query.isError)
    return (
      <>
        <Notice tone="danger">{errorMessage(query.error, common)}</Notice>
        <Action secondary label={common.retry} onPress={() => void query.refetch()} />
      </>
    );
  if (query.isPending || query.isRefetching) return <Notice role="status">{common.loading}</Notice>;
  const rows = uniqueSpendingRows(query.data.pages);
  if (!rows.length) return <Copy>{t.empty}</Copy>;
  return (
    <View style={{ gap: spacing.small }}>
      {rows.map((row) => {
        const original = f.originalAmount(row.amount, row.ledger.baseCurrency);
        const amount =
          row.displayAmount === null
            ? row.unavailableReason === 'future'
              ? t.future
              : t.waiting
            : (row.quoteDate ? '≈ ' : '') + f.currency(row.displayAmount, summary.displayCurrency);
        const label = row.description || categoryLabel(row.category, common);
        const caption = f.date(row.date) + ' · ' + row.tripName;
        const reference =
          row.ledger.baseCurrency === summary.displayCurrency
            ? ''
            : original +
              (row.quoteDate
                ? ' · ' + formatIcuMessage(f.locale, t.quote, { date: f.date(row.quoteDate) })
                : '');
        return (
          <Pressable
            key={row.id}
            testID={'stats-expense-' + row.id}
            accessibilityRole="button"
            accessibilityLabel={[label, amount, caption, reference].filter(Boolean).join(', ')}
            onPress={() =>
              router.push({
                pathname: '/trips/[id]/expenses/[expenseId]',
                params: { id: row.tripId, expenseId: row.id, from: 'stats' },
              })
            }
            style={({ pressed }) => ({
              gap: spacing.tiny,
              borderBottomWidth: sizing.border,
              borderColor: p.border,
              minHeight: sizing.touch,
              padding: spacing.small,
              backgroundColor: pressed ? p.selected : undefined,
            })}
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: spacing.small,
              }}
            >
              <Text
                style={{ ...typography.body, color: p.ticket, fontWeight: '600', flexShrink: 1 }}
              >
                {label}
              </Text>
              <Text
                style={{
                  ...typography.body,
                  color: p.text,
                  flexShrink: 1,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {amount}
              </Text>
            </View>
            <Text style={{ ...typography.label, color: p.muted }}>{caption}</Text>
            {!!reference && (
              <Text style={{ ...typography.label, color: p.muted }}>{reference}</Text>
            )}
          </Pressable>
        );
      })}
      {query.hasNextPage && (
        <Action
          secondary
          label={common.loadMoreExpenses}
          busy={query.isFetchingNextPage}
          testID="stats-load-more"
          onPress={() => {
            if (!query.isFetching) void query.fetchNextPage();
          }}
        />
      )}
    </View>
  );
}
