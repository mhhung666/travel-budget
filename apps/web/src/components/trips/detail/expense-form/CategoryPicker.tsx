'use client';

import { Check, MoveHorizontal } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CATEGORIES } from '@/constants/categories';
import { CategoryIcon } from '@/components/TravelIcon';

interface CategoryPickerProps {
  value: string;
  onChange: (categoryCode: string) => void;
}

export function CategoryPicker({ value, onChange }: CategoryPickerProps) {
  const t = useTranslations();
  const selectedButton = useRef<HTMLButtonElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const button = selectedButton.current;
    const row = button?.parentElement;
    if (!button || !row) return;
    // Keep a restored category or a preset in view without moving the form
    // away from the amount field or taking the keyboard focus.
    const reveal = () => {
      setScrollable(row.scrollWidth > row.clientWidth + 1);
      const item = button.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      if (item.left < bounds.left) row.scrollLeft += item.left - bounds.left;
      else if (item.right > bounds.right) row.scrollLeft += item.right - bounds.right;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, [value]);
  return (
    <fieldset className="expense-categories min-w-0">
      <legend className="mb-2 w-full text-sm font-semibold text-foreground">
        {scrollable && (
          <MoveHorizontal aria-hidden className="float-right size-5 text-muted-foreground" />
        )}
        {t('expense.form.category')}
      </legend>
      <div className="flex snap-x snap-mandatory gap-1 overflow-x-auto py-1 [scrollbar-width:thin] md:flex-wrap md:justify-center">
        {CATEGORIES.map((cat) => {
          const selected = value === cat.code;
          return (
            <button
              key={cat.code}
              ref={selected ? selectedButton : undefined}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(cat.code)}
              className="expense-ticket relative flex snap-start flex-col items-center justify-center gap-1 rounded-xl border-2 border-transparent px-1 pb-2 pt-4 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 motion-reduce:transition-none"
            >
              <CategoryIcon code={cat.code} size={26} accent={selected ? 'active' : 'gold'} />
              <span className="w-full text-balance [overflow-wrap:anywhere]">{t(cat.nameKey)}</span>
              {selected && (
                <span
                  className="ticket-check absolute right-0 top-0 flex size-4 items-center justify-center rounded-full"
                  aria-hidden
                >
                  <Check size={13} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
