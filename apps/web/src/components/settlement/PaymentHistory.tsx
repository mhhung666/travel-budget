'use client';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Plus, Trash2, ReceiptText } from 'lucide-react';
import type { PaymentRecord } from '@/types';
import { intlLocale } from '@/lib/relativeTime';
import { formatCurrency } from '@/constants/currencies';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface PaymentHistoryProps {
  payments: PaymentRecord[];
  /** 是否為成員（可登記／刪除）。公開分享檢視為 false，純唯讀。 */
  canManage: boolean;
  onRecord: () => void;
  onDelete: (id: string) => void;
  /** 旅行是否已有支出；沒有時「登記還款」降為次要按鈕，空白提示改說明可先登記預付款。 */
  hasExpenses?: boolean;
  hasSuggestions?: boolean;
}

/**
 * 已登記還款的歷史清單。結算餘額已把這些款項淨額抵銷；此處讓使用者看見、
 * 補登（含計畫外／部分還款）與刪除。
 */
export default function PaymentHistory({
  payments,
  canManage,
  onRecord,
  onDelete,
  hasExpenses = true,
  hasSuggestions = false,
}: PaymentHistoryProps) {
  const baseCurrency = useLedgerCurrency();
  const t = useTranslations('settlement');
  const locale = useLocale();
  const dateFmt = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium' });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-[min(1.5rem,5vw)] pb-4 [overflow-wrap:anywhere]">
        <CardTitle className="flex min-w-0 flex-wrap items-center gap-2 text-lg font-semibold">
          <ReceiptText className="h-5 w-5 text-muted-foreground" />
          {t('paymentHistory')}
          {payments.length > 0 && (
            <span className="text-sm font-normal text-muted-foreground">({payments.length})</span>
          )}
        </CardTitle>
        {canManage && (
          <Button
            size="sm"
            variant={hasExpenses ? 'outline' : 'ghost'}
            aria-haspopup="dialog"
            className={`h-auto min-h-11 max-w-full gap-1 whitespace-normal ${hasExpenses ? '' : 'text-muted-foreground'}`}
            onClick={onRecord}
          >
            <Plus className="h-4 w-4" />
            {t(hasSuggestions ? 'recordOther' : 'recordPayment')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="px-[min(1.5rem,5vw)] [overflow-wrap:anywhere]">
        {payments.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-6">
            {t(hasExpenses || !canManage ? 'paymentHistoryEmpty' : 'paymentHistoryNoExpenses')}
          </p>
        ) : (
          <ul className="space-y-2">
            {payments.map((p) => (
              <li
                key={p.id}
                className="grid grid-cols-[minmax(0,1fr)_fit-content(58%)] items-center gap-2 rounded-lg border bg-card px-3 py-2.5 [overflow-wrap:anywhere]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    <span className="min-w-0">{p.fromName}</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0">{p.toName}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {dateFmt.format(new Date(p.createdAt))}
                    {p.note ? ` · ${p.note}` : ''}
                  </p>
                </div>
                <div className="flex min-w-0 flex-wrap items-center justify-end gap-1 text-right">
                  <span className="font-semibold tabular-nums text-success">
                    {formatCurrency(p.amount, baseCurrency, locale)}
                  </span>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="min-h-11 min-w-11 text-destructive-text hover:text-destructive-text hover:bg-destructive/10"
                      onClick={() => onDelete(p.id)}
                      aria-label={t('deletePayment')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
