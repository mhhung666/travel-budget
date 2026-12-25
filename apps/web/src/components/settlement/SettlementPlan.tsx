'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useLocale, useTranslations } from 'next-intl';
import {
  ArrowRight,
  Lightbulb,
  PencilLine,
  BellRing,
  Loader2,
  PartyPopper,
  Plus,
  ReceiptText,
  Scale,
} from 'lucide-react';
import type { Transaction } from '@/types';
import { formatCurrency } from '@/constants/currencies';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common';

interface SettlementPlanProps {
  transactions: Transaction[];
  /** 顯示換算用匯率表（呼叫端已把旅程自訂匯率蓋過即時匯率，見 lib/tripCurrency）。 */
  exchangeRates?: Record<string, number>;
  loadingRates?: boolean;
  /** 顯示幣別選項（旅程常用幣別排前）；未傳則用預設順序。 */
  currencyOptions?: string[];
  /** 成員專屬：點擊建議轉帳的「標記已付」（依身分顯示為「確認已收到／我已付款」）時觸發（登記一筆還款）。未傳即唯讀。 */
  onMarkPaid?: (transaction: Transaction) => void;
  /** 成員 ID → 頭像 URL。 */
  avatarUrlById?: Record<string, string | null>;
  /** 當事人（被欠款者）按下「提醒還款」時觸發，對該筆轉帳的付款人寄出提醒。未傳即不顯示。 */
  onRemind?: (transaction: Transaction) => void;
  virtualMemberIds?: ReadonlySet<string>;
  /** 目前登入者 ID——只有當其為某筆轉帳的「收款人」時才顯示提醒按鈕。 */
  currentUserId?: string;
  /** 正在寄送提醒的轉帳鍵（`${fromId}__${toId}`），用於該列按鈕的 loading 狀態。 */
  remindingKey?: string | null;
  /** 旅行是否已有支出；沒有時空白狀態說「尚無需要結算的支出」而不是「已結清」。 */
  hasExpenses?: boolean;
  /** 是否已登記過還款；沒有轉帳時，有還款才算「已全部結清」，否則只是「無需互相轉帳」。 */
  hasPayments?: boolean;
  /** 成員專屬：沒有支出時的「記第一筆」。未傳即不顯示。 */
  onAddExpense?: () => void;
}

export default function SettlementPlan({
  transactions,
  onMarkPaid,
  avatarUrlById,
  onRemind,
  virtualMemberIds,
  currentUserId,
  remindingKey,
  hasExpenses = true,
  hasPayments = false,
  onAddExpense,
}: SettlementPlanProps) {
  const baseCurrency = useLedgerCurrency();
  const t = useTranslations('settlement');
  const locale = useLocale();

  const formatAmount = (amount: number) => formatCurrency(amount, baseCurrency, locale);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-[min(1.5rem,5vw)] pb-4 [overflow-wrap:anywhere]">
        <div className="min-w-0">
          <CardTitle className="flex min-w-0 flex-wrap items-center gap-2 text-lg font-semibold">
            {t('plan')}
            {transactions.length > 0 && (
              <span className="text-sm font-normal text-muted-foreground">
                ({transactions.length} {t('transferCount')})
              </span>
            )}
          </CardTitle>
        </div>
        <span className="rounded-md bg-muted px-2 py-1 text-sm font-medium text-muted-foreground">
          <span className="sr-only">{t('currency')} </span>
          {baseCurrency}
        </span>
      </CardHeader>
      <CardContent className="px-[min(1.5rem,5vw)] [overflow-wrap:anywhere]">
        {transactions.length === 0 ? (
          !hasExpenses && !hasPayments ? (
            <EmptyState
              icon={ReceiptText}
              title={t('noExpensesTitle')}
              description={t(onAddExpense ? 'noExpensesHint' : 'noExpensesReadOnly')}
              action={
                onAddExpense && (
                  <Button onClick={onAddExpense} className="gap-2">
                    <Plus className="h-4 w-4" />
                    {t('addFirstExpense')}
                  </Button>
                )
              }
              className="border-0 bg-transparent py-8"
            />
          ) : hasPayments ? (
            <EmptyState
              icon={PartyPopper}
              title={t('allSettledTitle')}
              description={t('allSettledHint')}
              className="border-0 bg-transparent py-8"
            />
          ) : (
            <EmptyState
              icon={Scale}
              title={t('noTransfersTitle')}
              description={t('noTransfersHint')}
              className="border-0 bg-transparent py-8"
            />
          )
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col gap-3">
              {transactions.map((transaction, index) => (
                <div
                  key={
                    transaction.fromId && transaction.toId
                      ? `${transaction.fromId}__${transaction.toId}`
                      : index
                  }
                  className="rounded-xl border border-warning/30 bg-warning/5 p-[min(1rem,4vw)] [overflow-wrap:anywhere]"
                >
                  <p className="mb-3 text-center text-xl font-bold tabular-nums text-foreground">
                    {formatAmount(transaction.amount)}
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
                          <p className="mt-1 text-xs text-muted-foreground">
                            {t(payer ? 'payer' : 'payee')}
                          </p>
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

                  {(() => {
                    if (!transaction.fromId || !transaction.toId) return null;
                    const virtualPayer = virtualMemberIds?.has(transaction.fromId);
                    // Only a creditor can request an email, and virtual members cannot receive one.
                    const canRemind =
                      !!onRemind && !!currentUserId && transaction.toId === currentUserId;
                    const reminding = remindingKey === `${transaction.fromId}__${transaction.toId}`;
                    // 按鈕依身分改字：收款人確認收到、付款人回報已付；旁觀的成員維持中性「標記已付」。
                    const markPaidLabel =
                      currentUserId && transaction.toId === currentUserId
                        ? t('confirmReceived')
                        : currentUserId && transaction.fromId === currentUserId
                          ? t('iPaid')
                          : t('markPaid');
                    if (!onMarkPaid && !canRemind) return null;
                    return (
                      <div className="mt-3 flex flex-wrap justify-center gap-2 border-t border-warning/20 pt-3">
                        {onMarkPaid && (
                          <Button
                            size="sm"
                            variant="outline"
                            aria-haspopup="dialog"
                            className="h-auto min-h-11 max-w-full gap-1.5 whitespace-normal border-success/40 text-success hover:bg-success/10 hover:text-success"
                            onClick={() => onMarkPaid(transaction)}
                          >
                            <PencilLine aria-hidden className="h-4 w-4" />
                            {markPaidLabel}
                          </Button>
                        )}
                        {canRemind && virtualPayer && (
                          <p className="w-full text-center text-sm text-muted-foreground">
                            {t('virtualReminderUnavailable')}
                          </p>
                        )}
                        {canRemind && !virtualPayer && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!remindingKey}
                            className="h-auto min-h-11 max-w-full gap-1.5 whitespace-normal border-warning/40 text-warning hover:bg-warning/10 hover:text-warning"
                            onClick={() => onRemind!(transaction)}
                          >
                            {reminding ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <BellRing className="h-4 w-4" />
                            )}
                            {t('remind')}
                          </Button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>

            <Alert
              variant="info"
              className="mt-4 px-2 [overflow-wrap:anywhere] [&>svg]:left-2 [&>svg~*]:pl-5"
            >
              <Lightbulb className="h-4 w-4" />
              <AlertTitle>{t('tip')}</AlertTitle>
              <AlertDescription className="mt-1 text-foreground">
                {t('tipContent')}
              </AlertDescription>
            </Alert>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
