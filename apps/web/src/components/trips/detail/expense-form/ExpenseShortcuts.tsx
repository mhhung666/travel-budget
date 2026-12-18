'use client';
import { useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { expenseCategories, type ExpenseShortcut } from '@travel-budget/contracts';
import { entryShortcuts, readPins, togglePin, type ShortcutId } from '@travel-budget/companion';
import { Pin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CategoryIcon } from '@/components/TravelIcon';

function watch(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener('travel-budget-pins', onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener('travel-budget-pins', onChange);
  };
}

export function ExpenseShortcuts({
  userId,
  form,
  pickItem,
}: {
  userId?: string;
  form: { description: string; category: string };
  pickItem: (name: string, category: string) => void;
}) {
  const tExpense = useTranslations('expense');
  const tCategory = useTranslations('category');
  const t = useTranslations('journeyEntry');
  const storageKey = 'entry-shortcuts:v1:' + userId;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState(false);
  const stored = useSyncExternalStore(
    watch,
    () => {
      try {
        return userId ? localStorage.getItem(storageKey) : null;
      } catch {
        return null;
      }
    },
    () => null
  );
  const pins = readPins(stored);
  function save(next: ShortcutId[]) {
    if (!userId) return;
    try {
      localStorage.setItem(storageKey, next.join(','));
      window.dispatchEvent(new Event('travel-budget-pins'));
      setError(false);
    } catch {
      setError(true);
    }
  }
  const localizeItem = ([key, category]: ExpenseShortcut) => ({
    key,
    category,
    description: tExpense(`form.quick.${key}`),
  });
  const { top, more, all } = entryShortcuts(pins);
  const quickItems = top.map(localizeItem);
  const extraItems = (editing ? all : more).map(localizeItem);
  if (
    form.description.trim() &&
    !all.some((item) => localizeItem(item).description === form.description)
  )
    return null;
  return (
    <div role="group" aria-label={tExpense('form.quick.quickItems')} className="expense-quick">
      <div className="expense-shortcuts grid gap-1.5">
        {quickItems.map(({ key, description, category }) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={form.description === description && form.category === category}
            className="h-auto min-h-11 min-w-0 whitespace-normal rounded-full px-1 text-sm [overflow-wrap:anywhere] aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() => pickItem(description, category)}
          >
            {pins.includes(key) && (
              <Pin className="h-3.5 w-3.5 shrink-0" aria-label={t('pinned')} />
            )}
            {description}
          </Button>
        ))}
      </div>
      <details
        className="mt-1.5"
        onToggle={(event) => {
          if (!event.currentTarget.open) setEditing(false);
        }}
      >
        <summary className="min-h-11 cursor-pointer py-3 text-center text-sm font-medium text-primary">
          {tExpense('form.quick.more')}
        </summary>
        {userId && (
          <div className="mb-2 space-y-1">
            <div className="flex flex-wrap justify-center gap-1">
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 whitespace-normal"
                aria-pressed={editing}
                onClick={() => setEditing(!editing)}
              >
                <Pin aria-hidden className="mr-1 h-4 w-4" />
                {editing ? t('done') : t('manage')}
              </Button>
              {editing && pins.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-11 whitespace-normal"
                  onClick={() => save([])}
                >
                  {t('reset')}
                </Button>
              )}
            </div>
            {editing && <p className="text-sm text-muted-foreground">{t('pinHelp')}</p>}
            {error && (
              <p role="alert" className="text-sm text-destructive-text">
                {t('failed')}
              </p>
            )}
          </div>
        )}
        <div className="grid gap-3 border-y py-3">
          {expenseCategories.map((code) => (
            <div key={code} className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
                <CategoryIcon code={code} size={18} />
                {tCategory(code)}
              </span>
              {extraItems
                .filter((item) => item.category === code)
                .map(({ key, description, category }) => (
                  <Button
                    key={key}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={
                      editing
                        ? pins.includes(key)
                        : form.description === description && form.category === category
                    }
                    className="h-auto min-h-11 max-w-full whitespace-normal rounded-full px-3 text-sm [overflow-wrap:anywhere] aria-pressed:border-primary aria-pressed:bg-primary/10"
                    onClick={(event) => {
                      if (editing) return save(togglePin(pins, key));
                      const panel = event.currentTarget.closest('details');
                      if (panel) {
                        panel.open = false;
                        panel.querySelector('summary')?.focus();
                      }
                      pickItem(description, category);
                    }}
                  >
                    {editing && pins.includes(key) && <Pin aria-hidden className="h-3.5 w-3.5" />}
                    {description}
                  </Button>
                ))}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
