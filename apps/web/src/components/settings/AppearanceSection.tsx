'use client';

import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { useHydrated } from '@/hooks/usePageLoading';

import LanguageSwitcher from '@/components/layout/LanguageSwitcher';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/** 外觀（/settings/appearance）：主題三段切換 + 語言。自 settings 單頁拆出（5.5）。 */
export function AppearanceSection() {
  const t = useTranslations('settings');
  const { theme, setTheme } = useTheme();
  // next-themes only knows the stored selection in the browser. Match the
  // server during hydration, then render the actual preference (including System).
  const selected = useHydrated() ? theme : undefined;

  return (
    <Card>
      <CardContent className="space-y-4 p-[min(1.5rem,5vw)] [overflow-wrap:anywhere]">
        <p className="text-sm text-muted-foreground">{t('appearance.autoSave')}</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span id="theme-label" className="text-sm font-medium text-foreground">
            {t('appearance.theme')}
          </span>
          <div
            role="group"
            aria-labelledby="theme-label"
            className="flex max-w-full flex-wrap rounded-lg border border-border p-0.5"
          >
            {(['light', 'dark', 'system'] as const).map((value) => (
              <Button
                key={value}
                type="button"
                variant={selected === value ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={selected === value}
                className="h-auto min-h-11 min-w-11 flex-1 whitespace-normal px-3 py-2 text-sm"
                onClick={() => setTheme(value)}
              >
                {t(`appearance.${value}`)}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-medium text-foreground">{t('appearance.language')}</span>
          <LanguageSwitcher showLabel />
        </div>
      </CardContent>
    </Card>
  );
}
