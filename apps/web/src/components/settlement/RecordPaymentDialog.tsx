'use client';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';
import { isCentShare } from '@travel-budget/contracts';
import { useLedgerCurrency } from '@/components/trips/space/LedgerCurrency';

import { useId, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, ArrowRight, HandCoins } from 'lucide-react';
import type { RecordPaymentInput } from '@/lib/validation';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export interface PaymentMemberOption {
  id: string;
  name: string;
}

interface RecordPaymentDialogProps {
  open: boolean;
  onClose: () => void;
  members: PaymentMemberOption[];
  /** 由某筆建議轉帳帶入的預填值；null 代表空白（自行登記任意付款）。 */
  initial: { fromId: string; toId: string; amount: number } | null;
  onSubmit: (input: RecordPaymentInput) => Promise<void>;
}

/**
 * 登記一筆還款（標記「已付清」）。付款人／收款人以下拉選單選擇（預填自點擊的
 * 建議轉帳，但可調整以支援部分結清或計畫外的還款）；金額為旅程基準幣。
 */
export default function RecordPaymentDialog({
  open,
  onClose,
  members,
  initial,
  onSubmit,
}: RecordPaymentDialogProps) {
  const baseCurrency = useLedgerCurrency();
  const tLedger = useTranslations('ledger');
  const fieldId = useId();
  const t = useTranslations('settlement');
  const tCommon = useTranslations('common');

  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Polling or a parent rerender can recreate the suggestion object. Keep an
  // edited partial payment until the dialog reopens or the actual target changes.
  const initialFrom = initial?.fromId ?? '';
  const initialTo = initial?.toId ?? '';
  const initialAmount = initial?.amount ?? 0;
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 開啟對話框時帶入預填，為刻意的同步
    setFromId(initialFrom);
    setToId(initialTo);
    setAmount(initialAmount > 0 ? String(initialAmount) : '');
    setNote('');
    setError('');
  }, [open, initialFrom, initialTo, initialAmount]);

  // 送出前就顯示的衝突：成員不足或付款人＝收款人（例如預填或改選造成），並停用「登記」。
  const conflict =
    members.length < 2
      ? t('errorNeedTwoMembers')
      : fromId && fromId === toId
        ? t('errorSamePerson')
        : '';
  const shownError = conflict || error;
  // 收款人選單不列出付款人；但若目前已選成同一人，保留該項讓衝突看得見、可改選。
  const payeeOptions = members.filter((m) => m.id !== fromId || m.id === toId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (members.length < 2) {
      setError(t('errorNeedTwoMembers'));
      return;
    }
    if (!fromId || !toId) {
      setError(t('errorSelectMembers'));
      return;
    }
    if (fromId === toId) {
      setError(t('errorSamePerson'));
      return;
    }
    if (!isCentShare(amt) || amt <= 0) {
      setError(t('errorAmount'));
      return;
    }

    setIsSaving(true);
    setError('');
    try {
      await onSubmit({
        from_id: fromId,
        to_id: toId,
        amount: amt,
        note: note.trim() || undefined,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && !isSaving && onClose()}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] overflow-y-auto rounded-2xl p-4 [overflow-wrap:anywhere] sm:max-w-[440px] sm:p-6">
        <DialogHeader className="text-left">
          <DialogTitle className="flex min-h-8 items-center gap-2 pr-10">
            <HandCoins className="h-5 w-5 text-primary" />
            {t('recordPayment')}
          </DialogTitle>
          <DialogDescription>{t('recordPaymentDescription')}</DialogDescription>
        </DialogHeader>

        <p className="text-sm text-muted-foreground">
          {tLedger('precision', { currency: baseCurrency })}
        </p>
        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {shownError && (
            <Alert variant="destructive">
              <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
              <AlertDescription>{ledgerErrorMessage(shownError, tLedger)}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-2">
            <div className="min-w-0 flex-1 space-y-2">
              <Label id={`${fieldId}-payer-label`} htmlFor={`${fieldId}-payer`}>
                {t('payer')}
              </Label>
              <Select
                value={fromId}
                onValueChange={(v) => {
                  setFromId(v);
                  setError('');
                }}
              >
                <SelectTrigger
                  className="h-auto whitespace-normal text-left [&>span]:line-clamp-none"
                  id={`${fieldId}-payer`}
                  aria-labelledby={`${fieldId}-payer-label`}
                >
                  <SelectValue placeholder={t('selectMember')} />
                </SelectTrigger>
                <SelectContent>
                  {members.map((m) => (
                    <SelectItem
                      className="min-h-11 whitespace-normal [overflow-wrap:anywhere]"
                      key={m.id}
                      value={m.id}
                    >
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ArrowRight className="mb-3 hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" />
            <div className="min-w-0 flex-1 space-y-2">
              <Label id={`${fieldId}-payee-label`} htmlFor={`${fieldId}-payee`}>
                {t('payee')}
              </Label>
              <Select
                value={toId}
                onValueChange={(v) => {
                  setToId(v);
                  setError('');
                }}
              >
                <SelectTrigger
                  className="h-auto whitespace-normal text-left [&>span]:line-clamp-none"
                  id={`${fieldId}-payee`}
                  aria-labelledby={`${fieldId}-payee-label`}
                >
                  <SelectValue placeholder={t('selectMember')} />
                </SelectTrigger>
                <SelectContent>
                  {payeeOptions.map((m) => (
                    <SelectItem
                      className="min-h-11 whitespace-normal [overflow-wrap:anywhere]"
                      key={m.id}
                      value={m.id}
                    >
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="payment-amount">{t('amountLabel')}</Label>
            <Input
              id="payment-amount"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="payment-note">{t('noteLabel')}</Label>
            <Input
              id="payment-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('notePlaceholder')}
              maxLength={200}
            />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={isSaving}>
              {tCommon('cancel')}
            </Button>
            <Button type="submit" disabled={isSaving || !!conflict}>
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('record')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
