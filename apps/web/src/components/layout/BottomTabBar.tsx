'use client';

import { useContext } from 'react';
import { pageLink, PageNavigation } from './PageNavigation';
import { ReceiptText, UserRound } from 'lucide-react';
import { ROUTES } from '@/constants/routes';
import { TravelIcon } from '@/components/TravelIcon';
import { Link, usePathname } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { trackNavigation, type NavigationTarget } from '@/lib/navigationEvents';

/**
 * 行動端底部分頁列（< md 顯示）。
 * - 高頻「記一筆」固定在五欄中央，個人統計作為右側一級入口。
 * - 「我的」涵蓋個人設定與年度回顧（Wrapped 為季節性功能，不佔一級入口）。
 * - safe-area：pb-[env(safe-area-inset-bottom)] 讓 iPhone Home Indicator 不壓內容。
 */
export function BottomTabBar({
  onQuickAdd,
  onQuickAddIntent,
  prefetch,
}: {
  onQuickAdd: () => void;
  onQuickAddIntent?: () => void;
  prefetch?: (href: string) => true | undefined;
}) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const open = useContext(PageNavigation);

  const tabs = [
    {
      href: '/trips',
      label: t('trips'),
      icon: 'trips',
      match: ['/trips'],
      target: 'trips',
    },
    { href: '/map', label: t('map'), icon: 'map', match: ['/map'], target: 'map' },
    {
      href: '/stats',
      label: t('statsTab'),
      icon: 'stats',
      match: ['/stats'],
      target: 'stats',
    },
    {
      href: '/settings',
      label: t('me'),
      icon: 'me',
      match: ['/settings', '/wrapped', '/collections'],
      target: 'me',
    },
  ] satisfies {
    href: string;
    label: string;
    icon: 'trips' | 'map' | 'stats' | 'me';
    match: string[];
    target: NavigationTarget;
  }[];

  const isActive = (match: readonly string[]) =>
    match.some((m) => pathname === m || (m !== ROUTES.TRIPS && pathname.startsWith(`${m}/`)));

  const renderTabs = (items: typeof tabs) =>
    items.map((tab) => {
      const active = isActive(tab.match);
      return (
        <Link
          key={tab.href}
          href={tab.href}
          prefetch={prefetch?.(tab.href)}
          onNavigate={pageLink(open, pathname, tab.href)}
          onClick={() => trackNavigation(tab.target, 'mobile_tab')}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex min-w-0 flex-col items-center justify-center gap-1 font-medium transition-colors',
            active
              ? 'relative font-semibold text-primary before:absolute before:inset-x-1/4 before:top-0 before:h-[2px] before:bg-current'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {tab.icon === 'me' ? (
            <UserRound size={21} aria-hidden />
          ) : (
            <TravelIcon name={tab.icon} accent={active ? 'active' : 'none'} size={22} />
          )}
          <span className="max-w-full text-balance">{tab.label}</span>
        </Link>
      );
    });
  return (
    <nav
      aria-label={t('bottomNav')}
      className="app-tabs fixed inset-x-0 bottom-0 z-50 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div className="grid h-16 grid-cols-5 text-center text-xs leading-[1.1] [overflow-wrap:anywhere]">
        {renderTabs(tabs.slice(0, 2))}
        <button
          type="button"
          onPointerDown={onQuickAddIntent}
          onFocus={onQuickAddIntent}
          onClick={() => {
            trackNavigation('quick_add', 'mobile_tab');
            onQuickAdd();
          }}
          className="flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 font-semibold text-primary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="-mt-3 flex h-[min(2.5rem,16vw)] w-[min(2.5rem,16vw)] shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md">
            <ReceiptText className="h-5 w-5" aria-hidden />
          </span>
          <span className="max-w-full text-balance">{t('quickAdd')}</span>
        </button>
        {renderTabs(tabs.slice(2))}
      </div>
    </nav>
  );
}
