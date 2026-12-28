'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import type { Transaction } from '@/types';
import { formatCurrency } from '@/constants/currencies';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

/** Read-only transfer shown in a settlement plan and in the Tokyo example. */
export function SettlementTransfer({
  transaction,
  currency,
  avatarUrlById,
  currentUserId,
}: {
  transaction: Transaction;
  currency: string;
  avatarUrlById?: Record<string, string | null>;
  currentUserId?: string;
}) {
  const t = useTranslations('settlement');
  const locale = useLocale();
  return (
    <>
      <p className="mb-3 text-center text-xl font-bold tabular-nums text-foreground">
        {formatCurrency(transaction.amount, currency, locale)}
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 text-center">
        {(['from', 'to'] as const).map((side) => {
          const payer = side === 'from';
          const id = payer ? transaction.fromId : transaction.toId;
          const name = transaction[side];
          return (
            <div
              key={side}
              className={payer ? 'col-start-1 row-start-1' : 'col-start-3 row-start-1'}
            >
              <Avatar
                aria-hidden
                className={
                  payer
                    ? 'mx-auto size-9 bg-destructive/10 text-destructive-text'
                    : 'mx-auto size-9 bg-success/10 text-success'
                }
              >
                <AvatarImage src={avatarUrlById?.[id ?? ''] ?? ''} alt="" />
                <AvatarFallback className="bg-transparent font-bold">
                  {name.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <p className="mt-1 text-xs text-muted-foreground">{t(payer ? 'payer' : 'payee')}</p>
              <p className="font-semibold text-foreground">
                {name}
                {currentUserId && id === currentUserId && (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    ({t('you')})
                  </span>
                )}
              </p>
            </div>
          );
        })}
        <ArrowRight
          aria-hidden
          className="col-start-2 row-start-1 mt-2 size-5 text-muted-foreground"
        />
      </div>
    </>
  );
}
