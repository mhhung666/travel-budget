'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { TrendingUp, TrendingDown, CheckCircle, Minus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { Balance, Transaction } from '@/types';
import { formatCurrency } from '@/constants/currencies';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface SettlementBalancesProps {
  balances: Balance[];
  transactions?: Transaction[];
  onRecord?: (transaction: Transaction) => void;
  avatarUrlById?: Record<string, string | null>;
  /** 目前登入者的 userId；有值時「我」的卡片排最前並加標記（5.4 以我為中心）。 */
  currentUserId?: string;
  /** 旅行是否有支出或還款；都沒有時餘額為 0 只代表「尚無分攤」，不標「已結清」也不顯示 `+NT$0`。 */
  hasActivity?: boolean;
}

export default function SettlementBalances({
  balances,
  transactions = [],
  onRecord,
  avatarUrlById,
  currentUserId,
  hasActivity = true,
}: SettlementBalancesProps) {
  const baseCurrency = useLedgerCurrency();
  const t = useTranslations('settlement');
  const locale = useLocale();
  const money = (amount: number) => formatCurrency(amount, baseCurrency, locale);

  // A balance may have several payees. Never infer the recipient from a name
  // or prefill the full balance for a partial suggestion.
  const byPayer = new Map<string, Transaction[]>();
  if (onRecord) {
    for (const tx of transactions) {
      if (!tx.fromId || !tx.toId) continue;
      const items = byPayer.get(tx.fromId) ?? [];
      items.push(tx);
      byPayer.set(tx.fromId, items);
    }
  }

  const ordered = currentUserId
    ? [...balances].sort(
        (a, b) => Number(b.userId === currentUserId) - Number(a.userId === currentUserId)
      )
    : balances;

  return (
    <Card>
      <CardHeader className="px-[min(1.5rem,5vw)] [overflow-wrap:anywhere]">
        <CardTitle>{t('perPerson')}</CardTitle>
      </CardHeader>
      <CardContent className="px-[min(1.5rem,5vw)] [overflow-wrap:anywhere]">
        {/* 每人一列、分隔線隔開：不再卡片包卡片，讓金額成為視線焦點 */}
        <ul className="divide-y">
          {ordered.map((balance) => {
            const tone =
              balance.balance > 0
                ? 'text-success'
                : balance.balance < 0
                  ? 'text-destructive-text'
                  : 'text-muted-foreground';
            const StatusIcon =
              balance.balance > 0
                ? TrendingUp
                : balance.balance < 0
                  ? TrendingDown
                  : hasActivity
                    ? CheckCircle
                    : Minus;
            return (
              <li
                key={balance.userId}
                className="grid grid-cols-[minmax(0,1fr)_fit-content(55%)] items-center gap-x-2 gap-y-1.5 py-3 [overflow-wrap:anywhere] first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar className="h-9 w-9 shrink-0 bg-primary">
                    <AvatarImage
                      src={avatarUrlById?.[balance.userId] ?? ''}
                      alt={balance.username}
                    />
                    <AvatarFallback className="text-primary-foreground bg-primary">
                      {balance.username.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="min-w-0 font-semibold">{balance.username}</span>
                      {balance.userId === currentUserId && (
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-medium">
                          {t('you')}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>
                <div className={cn('min-w-0 text-right', tone)}>
                  {hasActivity && (
                    <p className="text-base font-bold tabular-nums sm:text-lg">
                      {balance.balance >= 0 ? '+' : ''}
                      {money(balance.balance)}
                    </p>
                  )}
                  <p className="flex items-center justify-end gap-1 text-xs font-medium">
                    <StatusIcon className="h-3.5 w-3.5" aria-hidden />
                    {balance.balance > 0
                      ? t('shouldReceive')
                      : balance.balance < 0
                        ? t('shouldPay')
                        : hasActivity
                          ? t('settled')
                          : t('noShareYet')}
                  </p>
                </div>
                {hasActivity && (
                  <p className="col-span-full flex flex-wrap justify-between gap-x-2 text-sm text-muted-foreground tabular-nums">
                    <span>
                      {t('totalPaid')} {money(balance.totalPaid)}
                    </span>
                    <span>
                      {t('totalOwed')} {money(balance.totalOwed)}
                    </span>
                  </p>
                )}
                {onRecord &&
                  byPayer.get(balance.userId)?.map((tx) => (
                    <Button
                      key={tx.toId}
                      variant="outline"
                      className="col-span-full h-auto min-h-11 whitespace-normal text-left"
                      aria-haspopup="dialog"
                      onClick={() => onRecord(tx)}
                    >
                      {t('recordTo', { name: tx.to, amount: money(tx.amount) })}
                    </Button>
                  ))}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
