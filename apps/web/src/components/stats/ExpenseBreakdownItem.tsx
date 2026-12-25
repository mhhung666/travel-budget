import type { ReactNode } from 'react';
import { Calendar } from 'lucide-react';
import { AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import type { CategoryStat, TagStat } from '@/types';

interface ExpenseBreakdownItemProps {
  stat: CategoryStat | TagStat;
  icon: ReactNode;
  label: string;
  formatCurrency: (amount: number) => string;
  formatDate: (date: string) => string;
  t: (key: string, values?: { count: number }) => string;
}

/** Keep totals right-aligned and let them move below long labels at high zoom. */
export function ExpenseBreakdownItem({
  stat,
  icon,
  label,
  formatCurrency,
  formatDate,
  t,
}: ExpenseBreakdownItemProps) {
  return (
    <AccordionItem
      value={'tag' in stat ? stat.tag : stat.category}
      className="expense-breakdown rounded-2xl border-none bg-card px-1 shadow-sm transition-shadow [overflow-wrap:anywhere] data-[state=open]:shadow-md"
    >
      <AccordionTrigger className="min-w-0 gap-2 px-3 py-3 text-left hover:no-underline">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="flex min-w-0 flex-[1_1_8rem] items-center gap-2">
            <span
              aria-hidden
              className="expense-breakdown-icon flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10"
            >
              {icon}
            </span>
            <span className="min-w-0">
              <span className="block text-base font-semibold leading-tight">{label}</span>
              <span className="mt-0.5 block text-xs font-medium text-muted-foreground">
                {t('expenseCount', { count: stat.count })}
              </span>
            </span>
          </span>
          <span className="ml-auto max-w-full text-right text-lg font-bold tabular-nums text-primary">
            {formatCurrency(stat.total)}
          </span>
        </span>
      </AccordionTrigger>
      <AccordionContent className="px-3 pb-3 pt-0">
        <ul className="space-y-2 border-t border-dashed pt-3">
          {stat.details.map((detail) => (
            <li
              key={detail.id}
              className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/30 p-3"
            >
              <div className="min-w-0 flex-[1_1_10rem]">
                <p className="text-sm font-medium">{detail.description || t('noDescription')}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <Calendar aria-hidden size={12} />
                  <time dateTime={detail.date}>{formatDate(detail.date)}</time>
                  {detail.tripName && <span>{detail.tripName}</span>}
                </p>
              </div>
              <span className="ml-auto max-w-full text-right text-sm font-bold tabular-nums">
                {formatCurrency(detail.amount)}
              </span>
            </li>
          ))}
        </ul>
      </AccordionContent>
    </AccordionItem>
  );
}
