'use client';

import Image from 'next/image';
import { ROUTES } from '@/constants/routes';
import { Link } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import LanguageSwitcher from './LanguageSwitcher';
import { ThemeToggle } from './ThemeToggle';
import { Button } from '@/components/ui/button';

/**
 * 免登入說明/分享/邀請頁的唯讀殼：logo + 語言/主題切換 + 登入 CTA。
 * 已登入者 CTA 改為「我的旅行」。由 (public)/layout.tsx 渲染。
 */
export function PublicShell({
  loggedIn,
  children,
}: {
  loggedIn: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations('nav');

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-[var(--offline-inset,0px)] z-50 border-b bg-background/95 pt-[max(0px,env(safe-area-inset-top)-var(--offline-inset,0px))] backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="container mx-auto flex min-h-[56px] items-center justify-between gap-[4px] px-[16px] py-[6px]">
          <Link
            href={ROUTES.HOME}
            aria-label={t('home')}
            className="flex min-h-[44px] min-w-[44px] items-center gap-[8px]"
          >
            <Image
              src="/brand-mascot.png"
              alt=""
              width={32}
              height={32}
              className="size-[32px] shrink-0 object-contain"
              priority
            />
            <span className="hidden truncate text-lg font-semibold text-foreground min-[360px]:inline">
              {t('home')}
            </span>
          </Link>
          <div className="flex min-w-0 max-w-[calc(100%_-_48px)] shrink-0 items-center gap-[4px] [&_button]:size-[44px] [&_button]:min-h-[44px] [&_button]:min-w-[44px]">
            <LanguageSwitcher />
            <ThemeToggle />
            <Button
              asChild
              variant="outline"
              size="sm"
              className="ml-[4px] h-auto min-h-[44px] whitespace-normal px-[10px] py-[6px] text-center [overflow-wrap:anywhere]"
            >
              <Link href={loggedIn ? ROUTES.TRIPS : ROUTES.LOGIN}>
                {loggedIn ? t('trips') : t('login')}
              </Link>
            </Button>
          </div>
        </div>
      </header>
      <main className="flex-1 pb-[env(safe-area-inset-bottom)]">{children}</main>
    </div>
  );
}
