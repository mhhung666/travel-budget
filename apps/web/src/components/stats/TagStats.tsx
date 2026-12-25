'use client';

import { Accordion } from '@/components/ui/accordion';
import { ExpenseBreakdownItem } from './ExpenseBreakdownItem';
import { Tag } from 'lucide-react';
import type { TagStat } from '@/types';

interface TagStatsProps {
  tagStats: TagStat[];
  formatCurrency: (amount: number) => string;
  formatDate: (date: string) => string;
  t: (key: string, values?: { count: number }) => string;
}

/**
 * 標籤統計（ROADMAP #18）——與 CategoryStats 同結構，但 key 為自由文字的 tag
 * 而非固定分類，故用單一 Tag 圖示（tag 無圖示對照表）。
 */
export default function TagStats({ tagStats, formatCurrency, formatDate, t }: TagStatsProps) {
  if (tagStats.length === 0) return null;

  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <div className="p-2 rounded-lg bg-primary text-primary-foreground shadow-sm">
          <Tag size={20} />
        </div>
        <h2 className="text-lg font-semibold">{t('tagStats')}</h2>
      </div>

      <div className="flex flex-col gap-3">
        <Accordion type="single" collapsible className="space-y-3">
          {tagStats.map((tagStat) => (
            <ExpenseBreakdownItem
              key={tagStat.tag}
              stat={tagStat}
              icon={<Tag size={18} />}
              label={tagStat.tag}
              formatCurrency={formatCurrency}
              formatDate={formatDate}
              t={t}
            />
          ))}
        </Accordion>
      </div>
    </>
  );
}
