'use client';

import { Accordion } from '@/components/ui/accordion';
import { ExpenseBreakdownItem } from './ExpenseBreakdownItem';
import { Grid2X2, Receipt } from 'lucide-react';
import { CategoryIcon } from '@/components/TravelIcon';
import type { CategoryStat } from '@/types';

interface CategoryStatsProps {
  categoryStats: CategoryStat[];
  cardGradient: string; // Not strictly needed with Tailwind but kept for API compatibility if needed (or removed)
  formatCurrency: (amount: number) => string;
  formatDate: (date: string) => string;
  t: (key: string, values?: { count: number }) => string;
  tCategory: (key: string) => string;
}

export default function CategoryStats({
  categoryStats,
  formatCurrency,
  formatDate,
  t,
  tCategory,
}: CategoryStatsProps) {
  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <div className="p-2 rounded-lg bg-primary text-primary-foreground shadow-sm">
          <Grid2X2 size={20} />
        </div>
        <h2 className="text-lg font-semibold">{t('categoryStats')}</h2>
      </div>

      <div className="flex flex-col gap-3">
        {categoryStats.length > 0 ? (
          <Accordion type="single" collapsible className="space-y-3">
            {categoryStats.map((cat) => (
              <ExpenseBreakdownItem
                key={cat.category}
                stat={cat}
                icon={<CategoryIcon code={cat.category} size={22} />}
                label={tCategory(cat.category)}
                formatCurrency={formatCurrency}
                formatDate={formatDate}
                t={t}
              />
            ))}
          </Accordion>
        ) : (
          <div className="text-center py-12 flex flex-col items-center">
            <Receipt size={48} strokeWidth={1} className="mb-4 text-muted-foreground" />
            <p className="text-muted-foreground">{t('noData')}</p>
          </div>
        )}
      </div>
    </>
  );
}
