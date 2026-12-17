'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  ArrowRight,
  ArrowDown,
  Lightbulb,
  Check,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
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
  currentUserId,
  remindingKey,
  hasExpenses = true,
  hasPayments = false,
  onAddExpense,
}: SettlementPlanProps) {
  const baseCurrency = useLedgerCurrency();
  const currencyId = useId();
  const t = useTranslations('settlement');
  const locale = useLocale();
  const selectedCurrency = baseCurrency;
  const options = [baseCurrency];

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
        <div className="w-[7.5rem] max-w-full">
          <Label htmlFor={currencyId} className="sr-only">
            {t('currency')}
          </Label>
          <Select value={selectedCurrency} onValueChange={() => {}} disabled>
            <SelectTrigger id={currencyId} aria-label={t('currency')} className="h-auto">
              <SelectValue placeholder={t('currency')} />
            </SelectTrigger>
            <SelectContent>
              {options.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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
                  key={index}
                  className="rounded-xl border border-warning/30 bg-warning/5 p-[min(1rem,4vw)] [overflow-wrap:anywhere]"
                >
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 w-full">
                    {/* Payer */}
                    <div className="flex min-w-0 flex-wrap items-center gap-3 w-full sm:w-auto justify-center sm:justify-start">
                      <Avatar className="h-10 w-10 border-2 border-destructive/30 bg-destructive/10">
                        <AvatarImage
                          src={avatarUrlById?.[transaction.fromId ?? ''] ?? ''}
                          alt={transaction.from}
                        />
                        <AvatarFallback className="text-destructive-text font-bold bg-transparent">
                          {transaction.from.charAt(0).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-xs text-muted-foreground">{t('payer')}</p>
                        <p className="font-semibold text-foreground">
                          {transaction.from}
                          {currentUserId && transaction.fromId === currentUserId && (
                            <span className="ml-1 text-xs font-normal text-muted-foreground">
                              ({t('you')})
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    {/* Amount & Arrow */}
                    <div className="text-center my-2 sm:my-0 flex-1 min-w-0 max-w-full">
                      <p className="text-lg font-bold tabular-nums text-foreground">
                        {formatAmount(transaction.amount)}
                      </p>
                      {selectedCurrency !== baseCurrency && (
                        <p className="text-xs text-muted-foreground">
                          ({formatCurrency(transaction.amount, baseCurrency, locale)})
                        </p>
                      )}
                      <div className="flex justify-center mt-1 text-muted-foreground/50">
                        <ArrowDown className="sm:hidden h-5 w-5" />
                        <ArrowRight className="hidden sm:block h-5 w-5" />
                      </div>
                    </div>

                    {/* Payee */}
                    <div className="flex min-w-0 flex-wrap items-center gap-3 w-full sm:w-auto justify-center sm:justify-end">
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">{t('payee')}</p>
                        <p className="font-semibold text-foreground">
                          {transaction.to}
                          {currentUserId && transaction.toId === currentUserId && (
                            <span className="ml-1 text-xs font-normal text-muted-foreground">
                              ({t('you')})
                            </span>
                          )}
                        </p>
                      </div>
                      <Avatar className="h-10 w-10 border-2 border-success/30 bg-success/10">
                        <AvatarImage
                          src={avatarUrlById?.[transaction.toId ?? ''] ?? ''}
                          alt={transaction.to}
                        />
                        <AvatarFallback className="text-success font-bold bg-transparent">
                          {transaction.to.charAt(0).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                    </div>
                  </div>

                  {(() => {
                    // 當事人（被欠款者）才看得到提醒按鈕：自己是這筆轉帳的收款人時。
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
                            className="h-auto max-w-full gap-1.5 whitespace-normal border-success/40 text-success hover:bg-success/10 hover:text-success"
                            onClick={() => onMarkPaid(transaction)}
                          >
                            <Check className="h-4 w-4" />
                            {markPaidLabel}
                          </Button>
                        )}
                        {canRemind && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={reminding}
                            className="h-auto max-w-full gap-1.5 whitespace-normal border-warning/40 text-warning hover:bg-warning/10 hover:text-warning"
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
