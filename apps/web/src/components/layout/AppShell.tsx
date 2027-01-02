'use client';

import { NavigationPreview } from '@/components/common/NavigationPreview';
import { PrimaryNavIcon, usePrimaryNavigation } from './PrimaryNavigation';
import { ExpenseDraftRecovery } from '@/components/expenses/ExpenseDraftRecovery';
import { skipToken, useQuery } from '@tanstack/react-query';
import { notificationKeys } from '@/hooks/queries/keys';
import { useState } from 'react';
import Image from 'next/image';
import { BarChart3, LogOut, Settings, Sparkles, Medal, ReceiptText, Users } from 'lucide-react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { logger } from '@/lib/logger';
import { useLogoutFlow } from '@/hooks/useLogoutFlow';
import { useTripPagePosition } from '@/hooks/useTripPagePosition';
import { useQuickExpenseIntent } from '@/hooks/queries/tripFormReads';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { useOverviewPrefetch } from './useOverviewPrefetch';
import { BottomTabBar } from './BottomTabBar';
import { PageNavigation, usePageNavigation, pageLink } from './PageNavigation';
import { QUICK_ADD_LAST_TRIP_KEY, tripIdFromPath } from '@/lib/quickAdd';
import { lazyDialog } from '@/components/common/lazyDialog';
import { ExpenseFormSheet } from '@/components/trips/DeferredDialogs';
import { MAP_LOGIN, ROUTES } from '@/constants/routes';
import { cn } from '@/lib/utils';
import { trackNavigation } from '@/lib/navigationEvents';

const GlobalQuickAddFlow = lazyDialog(
  async () => ({
    default: (await import('./GlobalQuickAddFlow')).GlobalQuickAddFlow,
  }),
  { delayFeedback: true }
);

export interface ShellUser {
  id: string;
  username: string;
  display_name: string;
  email: string;
  avatar_url: string | null;
}

/**
 * 登入後的 App Shell：由 (app)/layout.tsx 渲染一次，換頁只換內容區。
 * - 桌機（≥ md）：頂列 = logo + 旅行/地圖/好友 + 記一筆 + 鈴鐺 +「我的」選單。
 * - 行動（< md）：頂列只放 目前位置標題 + 鈴鐺與頭像選單；全域導覽走 BottomTabBar。
 *   跨旅行統計、成就、回顧與設定歸入「我的」。
 * - 頂列 sticky（非 fixed），內容不再需要 pt-24 魔術數字。
 */
export function AppShell({
  user,
  children,
}: {
  user: ShellUser | null;
  children: React.ReactNode;
}) {
  const t = useTranslations('nav');
  const friends = useTranslations('friends');
  // Subscribe to the existing bell refresh, without loading a full roster on every route.
  const { data: requests = 0 } = useQuery<number>({
    queryKey: notificationKeys.friendRequests,
    queryFn: skipToken,
  });
  const tCommon = useTranslations('common');
  const router = useRouter();
  const pathname = usePathname();
  useTripPagePosition(pathname);
  const prefetch = useOverviewPrefetch(user?.id);
  const { open, preview, pending } = usePageNavigation(prefetch(ROUTES.STATS));
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [preferredQuickAddTrip, setPreferredQuickAddTrip] = useState<string | null>(null);
  const [quickAddCurrentTrip, setQuickAddCurrentTrip] = useState<string | null>(null);
  const logout = useLogoutFlow(tCommon('pendingOfflineLogout'));

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      logger.error('登出失敗', error);
    }
  };

  const primaryNavLinks = usePrimaryNavigation(requests);

  const personalNavLinks = [
    { href: '/collections', label: t('collections'), icon: Medal, target: 'collections' },
    { href: '/wrapped', label: t('wrapped'), icon: Sparkles, target: 'wrapped' },
  ] as const;

  const isActive = (href: string) =>
    pathname === href || (href !== ROUTES.TRIPS && pathname.startsWith(`${href}/`));
  const onQuickAddRoute = pathname === ROUTES.QUICK_ADD;
  const currentTrip = tripIdFromPath(pathname);
  const hasExpenseToolbar = currentTrip && pathname === ROUTES.TRIP_EXPENSES(currentTrip);
  const quickAddVisible = user != null && (quickAddOpen || onQuickAddRoute);
  const prepareQuickExpense = useQuickExpenseIntent();
  const warmQuickAdd = () => {
    GlobalQuickAddFlow.warm();
    ExpenseFormSheet.warm();
    // The open trip already owns the split reads under its exact URL key.
    if (!currentTrip) prepareQuickExpense();
  };

  const openQuickAdd = () => {
    warmQuickAdd();
    try {
      setPreferredQuickAddTrip(localStorage.getItem(QUICK_ADD_LAST_TRIP_KEY));
    } catch {
      setPreferredQuickAddTrip(null);
    }
    // 在旅行內按「記一筆」直接記到這趟；開啟當下記住，避免流程中換頁改變目標。
    setQuickAddCurrentTrip(tripIdFromPath(pathname));
    setQuickAddOpen(true);
  };

  const closeQuickAdd = () => {
    setQuickAddOpen(false);
    if (onQuickAddRoute) router.replace(ROUTES.TRIPS);
  };

  // 行程空間（/trips/[id]/*）在行動端由 TripSpaceShell 的頁首取代全域頂列
  // （返回鍵、行程名、成員、隨手記與更多選單），避免雙頂列吃掉可視高度。
  const inTripSpace = /^\/trips\/[^/]+/.test(pathname);

  // 行動端頂列標題：目前所在分頁（行程空間內的行程名稱標題屬 Phase 2 分頁殼）。
  const mobileTitle = (() => {
    if (pending === ROUTES.STATS) return t('stats');
    if (pending === ROUTES.SETTINGS) return t('me');
    if (isActive(ROUTES.SETTINGS_FRIENDS)) return friends('title');
    if (isActive('/map')) return t('map');
    if (isActive('/stats')) return t('stats');
    if (isActive('/collections')) return t('collections');
    if (isActive('/wrapped')) return t('wrapped');
    if (isActive('/settings')) return t('me');
    if (isActive(ROUTES.QUICK_ADD)) return t('quickAdd');
    if (isActive('/trips')) return t('trips');
    return t('home');
  })();

  const displayName = user ? user.display_name || user.username : '';

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header
        className={cn(
          'app-header sticky top-[var(--offline-inset,0px)] z-50 border-b pt-[max(0px,env(safe-area-inset-top)-var(--offline-inset,0px))]',
          inTripSpace && !preview && 'hidden md:block'
        )}
      >
        <div
          className={cn(
            'container mx-auto flex min-h-14 items-center justify-between gap-2 px-[min(1rem,4vw)] md:h-16',
            user && 'md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)]'
          )}
        >
          {/* 左側：桌機 logo / 行動端目前位置標題 */}
          <Link href="/trips" className="flex min-w-0 items-center gap-2">
            <Image
              src="/brand-mascot.png"
              alt=""
              width={32}
              height={32}
              className="app-logo h-8 w-8 shrink-0 object-contain"
              priority
            />
            <span className="app-brand min-w-0 text-lg font-semibold text-foreground [overflow-wrap:anywhere] md:text-xl">
              <span className="md:hidden">{mobileTitle}</span>
              <span className="hidden md:inline">{t('home')}</span>
            </span>
          </Link>

          {/* 中間：主導覽（桌機）。訪客（未登入）不顯示——連結皆指向需登入頁。 */}
          <nav aria-label={t('home')} className={cn('hidden gap-1', user && 'md:flex')}>
            {user &&
              primaryNavLinks.map((link) => (
                <Button
                  key={link.href}
                  variant="ghost"
                  asChild
                  className={cn(
                    'relative min-h-11 gap-2 text-muted-foreground hover:bg-transparent hover:text-foreground',
                    isActive(link.href) &&
                      'font-semibold text-primary after:absolute after:inset-x-3 after:bottom-0 after:h-[2px] after:rounded-full after:bg-current'
                  )}
                >
                  <Link
                    href={link.href}
                    prefetch={link.target === 'friends' ? false : prefetch(link.href)}
                    aria-description={link.target === 'friends' ? link.description : undefined}
                    aria-current={isActive(link.href) ? 'page' : undefined}
                    onClick={() => trackNavigation(link.target, 'desktop_header')}
                    onNavigate={pageLink(open, pathname, link.href)}
                  >
                    <PrimaryNavIcon
                      target={link.target}
                      active={isActive(link.href)}
                      pending={requests > 0}
                    />
                    {link.label}
                  </Link>
                </Button>
              ))}
          </nav>

          {/* 右側：鈴鐺（手機/桌機共用）+ 使用者選單。訪客改顯示登入按鈕。 */}
          <div className="flex shrink-0 items-center justify-self-end gap-2">
            {!user ? (
              <Button asChild size="sm">
                <Link href={pathname === ROUTES.MAP ? MAP_LOGIN : ROUTES.LOGIN}>{t('login')}</Link>
              </Button>
            ) : (
              <>
                {!hasExpenseToolbar && (
                  <Button
                    onPointerDown={warmQuickAdd}
                    onFocus={warmQuickAdd}
                    onClick={() => {
                      trackNavigation('quick_add', 'desktop_header');
                      openQuickAdd();
                    }}
                    aria-label={t('quickAdd')}
                    className="hidden gap-2 md:flex"
                  >
                    <ReceiptText className="h-4 w-4" aria-hidden />
                    <span className="header-quick-label hidden xl:inline">{t('quickAdd')}</span>
                  </Button>
                )}
                <NotificationBell />

                <div className="flex items-center gap-2">
                  <span
                    className="header-name mr-1 hidden max-w-32 truncate md:inline text-sm text-muted-foreground"
                    title={displayName}
                  >
                    {displayName}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="relative rounded-full"
                        aria-label={tCommon('openUserMenu')}
                        aria-description={
                          requests ? friends('pendingCount', { count: requests }) : undefined
                        }
                      >
                        <Avatar className="h-8 w-8">
                          <AvatarImage src={user.avatar_url ?? ''} alt={displayName} />
                          <AvatarFallback className="bg-primary text-primary-foreground">
                            {displayName.charAt(0).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        {requests > 0 && (
                          <span
                            aria-hidden
                            className="absolute right-0.5 top-0.5 size-3 rounded-full border-2 border-background bg-destructive"
                          />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem asChild className="min-h-11">
                        <Link href={ROUTES.SETTINGS_FRIENDS} prefetch={false}>
                          <Users aria-hidden className="mr-2 size-4" />
                          {friends('title')}
                          {requests > 0 && (
                            <span className="ml-auto rounded-full bg-destructive px-2 text-xs font-semibold leading-5 text-destructive-foreground">
                              <span aria-hidden>{requests}</span>
                              <span className="sr-only">
                                {friends('pendingCount', { count: requests })}
                              </span>
                            </span>
                          )}
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild className="min-h-11">
                        <Link
                          href={ROUTES.STATS}
                          prefetch={prefetch(ROUTES.STATS)}
                          onClick={() => trackNavigation('stats', 'me_menu')}
                          onNavigate={pageLink(open, pathname, ROUTES.STATS)}
                        >
                          <BarChart3 aria-hidden className="mr-2 size-4" />
                          {t('stats')}
                        </Link>
                      </DropdownMenuItem>
                      {personalNavLinks.map((link) => (
                        <DropdownMenuItem
                          key={link.href}
                          onClick={() => {
                            trackNavigation(link.target, 'me_menu');
                            router.push(link.href);
                          }}
                        >
                          <link.icon className="mr-2 h-4 w-4" />
                          <span>{link.label}</span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => {
                          trackNavigation('settings', 'me_menu');
                          open(ROUTES.SETTINGS);
                        }}
                      >
                        <Settings className="mr-2 h-4 w-4" />
                        <span>{t('settings')}</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={handleLogout}>
                        <LogOut className="mr-2 h-4 w-4" />
                        <span>{t('logout')}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* 內容區：底部預留 TabBar 高度 + safe-area（桌機無 TabBar） */}
      <PageNavigation value={open}>
        <main className="flex-1 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-8">
          {user && <ExpenseDraftRecovery />}
          <NavigationPreview preview={preview}>{children}</NavigationPreview>
        </main>

        {/* 底部分頁列的分頁皆需登入，訪客不顯示。 */}
        {user && (
          <BottomTabBar
            onQuickAdd={openQuickAdd}
            requests={requests}
            onQuickAddIntent={warmQuickAdd}
            prefetch={prefetch}
          />
        )}
      </PageNavigation>

      {user && quickAddVisible && (
        <GlobalQuickAddFlow
          open={quickAddVisible}
          preferredTripId={preferredQuickAddTrip}
          currentTripId={onQuickAddRoute ? null : quickAddCurrentTrip}
          onClose={closeQuickAdd}
        />
      )}
    </div>
  );
}
