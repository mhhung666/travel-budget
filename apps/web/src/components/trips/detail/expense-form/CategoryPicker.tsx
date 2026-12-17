'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CATEGORIES } from '@/constants/categories';
import { CategoryIcon } from '@/components/TravelIcon';

interface CategoryPickerProps {
  value: string;
  onChange: (categoryCode: string) => void;
}

export function CategoryPicker({ value, onChange }: CategoryPickerProps) {
  const t = useTranslations();
  return (
    <fieldset className="expense-categories min-w-0">
      <legend className="mb-2 text-sm font-semibold text-foreground">
        {t('expense.form.category')}
      </legend>
      <div className="flex flex-wrap justify-center gap-1">
        {CATEGORIES.map((cat) => {
          const selected = value === cat.code;
          return (
            <button
              key={cat.code}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(cat.code)}
              className="expense-ticket relative flex flex-col items-center justify-center gap-2 rounded-2xl px-1 pb-3 pt-4 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring motion-reduce:transition-none"
            >
              <CategoryIcon code={cat.code} size={30} accent={selected ? 'active' : 'gold'} />
              <span className="w-full text-balance [overflow-wrap:anywhere]">{t(cat.nameKey)}</span>
              {selected && (
                <span
                  className="ticket-check absolute right-1 top-1 flex size-[14px] items-center justify-center rounded-full"
                  aria-hidden
                >
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
