'use client';

import { Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';

interface StatsSummaryCardProps {
  children?: ReactNode;
  totalAmount: number;
  totalExpenses: number;
  formatCurrency: (amount: number) => string;
  t: (key: string, values?: { count: number }) => string;
}

export default function StatsSummaryCard({
  children,
  totalAmount,
  totalExpenses,
  formatCurrency,
  t,
}: StatsSummaryCardProps) {
  return (
    <Card className="relative h-full overflow-hidden rounded-2xl border-none bg-brand-gradient text-white shadow-lg">
      {/* 裝飾性背景圖形 */}
      <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-white/10 blur-2xl" />

      <CardContent className="relative z-10 flex h-full flex-col justify-center p-5 sm:p-6">
        <div className="mb-1.5 flex items-center gap-2">
          <Wallet size={16} />
          <span className="text-sm font-medium">{t('totalSpent')}</span>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 text-[clamp(1.125rem,8vw,1.875rem)] font-extrabold tracking-tight tabular-nums sm:text-4xl">
            {formatCurrency(totalAmount)}
          </span>
          <span className="text-sm font-medium">
            · {t('expenseCount', { count: totalExpenses })}
          </span>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}
