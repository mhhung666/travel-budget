'use client';

import { useTranslations } from 'next-intl';
import type { MemberChoice } from '@/lib/memberNames';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface PayerDateFieldsProps {
  payerId: string;
  date: string;
  onPayerChange: (payerId: string) => void;
  onDateChange: (date: string) => void;
  members: MemberChoice[];
  currentUserId?: string;
}

/** 付款人與日期在新增時預設收合，編輯時直接顯示。 */
export function PayerDateFields({
  payerId,
  date,
  onPayerChange,
  onDateChange,
  members,
  currentUserId,
}: PayerDateFieldsProps) {
  const tExpense = useTranslations('expense');

  return (
    <div className="paired-fields">
      <div className="min-w-0 space-y-1">
        <Label className="text-xs text-muted-foreground">{tExpense('form.payer')}</Label>
        <Select value={payerId.toString()} onValueChange={onPayerChange}>
          <SelectTrigger
            className="h-auto min-w-0 text-left [&>span]:min-w-0 [&>span]:truncate"
            title={members.find(({ id }) => id === payerId)?.name}
            aria-label={tExpense('form.payer')}
          >
            <SelectValue placeholder={tExpense('form.payerPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {members.map((member) => (
              <SelectItem
                className="min-h-11 whitespace-normal [overflow-wrap:anywhere]"
                key={member.id}
                value={member.id.toString()}
              >
                {member.id === currentUserId
                  ? tExpense('form.payerSelf', { name: member.name })
                  : member.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="min-w-0 space-y-1">
        <Label htmlFor="expense-date" className="text-xs text-muted-foreground">
          {tExpense('form.date')}
        </Label>
        <Input
          id="expense-date"
          type="date"
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
        />
      </div>
    </div>
  );
}
