'use client';
import { useContext } from 'react';
import { PageNavigation } from '@/components/layout/PageNavigation';
import { usePageLoading } from '@/hooks/usePageLoading';
import { QueryFeedback } from '@/components/common/QueryFeedback';
import { SettingsMenuSkeleton } from '@/components/skeletons';
import { OfflineVersion } from '@/components/pwa/OfflineVersion';
import { CurrencyPreferenceRow } from '@/components/settings/CurrencyPreferenceRow';

import {
  BarChart3,
  Bot,
  Bell,
  ChevronRight,
  Lock,
  LogOut,
  Medal,
  Palette,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { useCurrentUser } from '@/hooks/queries';
import { useLogoutFlow } from '@/hooks/useLogoutFlow';
import { logger } from '@/lib/logger';
import { trackNavigation, type NavigationTarget } from '@/lib/navigationEvents';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

// Keep icons and spacing compact so enlarged text can wrap inside its own row.
const menuAction =
  'h-auto min-h-12 w-full justify-start gap-[12px] whitespace-normal px-[12px] text-left [overflow-wrap:anywhere] [&_svg]:size-[16px]';

/**
 * 「我的」（UI/UX 重設計 5.5）：由 588 行單頁平鋪改為列表式選單，
 * 每項進入獨立子頁（個人資料／修改密碼／通知／外觀），行動端捲動地獄消失。
 * 年度回顧與登出維持在此（自舊漢堡選單移入）。
 */
export default function SettingsPage() {
  const router = useRouter();
  const open = useContext(PageNavigation) ?? router.push;
  const t = useTranslations('settings');
  const tAssistants = useTranslations('assistants');
  const tNav = useTranslations('nav');
  const tFriends = useTranslations('friends');
  const tCommon = useTranslations('common');
  const logout = useLogoutFlow(tCommon('pendingOfflineLogout'));

  const userQuery = useCurrentUser(true, { refreshPreference: true });
  const { data: user } = userQuery;
  const loading = usePageLoading(userQuery);

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      logger.error('登出失敗', error);
    }
  };

  const openPersonalPage = (target: NavigationTarget, href: string) => {
    trackNavigation(target, 'me_menu');
    open(href);
  };

  if (loading) return <SettingsMenuSkeleton />;
  const version = (
    <p className="mt-6 text-center text-xs text-muted-foreground [overflow-wrap:anywhere]">
      <span className="block">
        {t('version', { version: process.env.APP_VERSION ?? 'dev' })}
        {process.env.APP_BUILD_ID && ` · ${process.env.APP_BUILD_ID}`}
      </span>
      <OfflineVersion />
    </p>
  );
  if (userQuery.isError || user === undefined) {
    // The build is local. A failed profile refresh must not expose the previous
    // profile or claim that those details are still on screen.
    return (
      <div className="container mx-auto max-w-2xl px-[16px] pt-4 [&_button]:scroll-my-20">
        <QueryFeedback
          inline
          hasData={false}
          isError={userQuery.isError}
          isFetching={userQuery.isFetching}
          isPaused={userQuery.isPaused}
          onRetry={() => void userQuery.refetch()}
        />
        {version}
      </div>
    );
  }
  if (!user)
    return (
      <div className="container mx-auto max-w-2xl px-4 py-6">
        <Button asChild>
          <Link href={ROUTES.LOGIN}>{tNav('login')}</Link>
        </Button>
      </div>
    );

  const items: { icon: LucideIcon; label: string; href: string }[] = [
    { icon: User, label: t('profile.title'), href: ROUTES.SETTINGS_ACCOUNT },
    { icon: Users, label: tFriends('title'), href: ROUTES.SETTINGS_FRIENDS },
    { icon: Bot, label: tAssistants('entry'), href: ROUTES.SETTINGS_ASSISTANTS },
    { icon: Lock, label: t('password.title'), href: ROUTES.SETTINGS_SECURITY },
    { icon: Bell, label: t('notifications.title'), href: ROUTES.SETTINGS_NOTIFICATIONS },
    { icon: Palette, label: t('appearance.title'), href: ROUTES.SETTINGS_APPEARANCE },
  ];

  return (
    <div className="container mx-auto max-w-2xl px-[16px] py-6 pb-8">
      <h1 className="mb-6 text-2xl font-bold text-foreground">{t('title')}</h1>

      {/* 頭像 + 名稱（點擊進個人資料） */}
      <Link
        href={ROUTES.SETTINGS_ACCOUNT}
        className="mb-6 flex items-center gap-[16px] rounded-xl border bg-card p-[16px] transition-colors hover:bg-muted/50"
      >
        <Avatar className="size-[56px]">
          <AvatarImage src={user.avatar_url ?? ''} alt={user.display_name ?? ''} />
          <AvatarFallback className="bg-primary text-lg text-primary-foreground">
            {(user.display_name || user.username || '?').charAt(0).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0">
          <span className="block truncate text-base font-medium text-foreground">
            {user.display_name}
          </span>
          <span className="block truncate text-sm text-muted-foreground">@{user.username}</span>
        </span>
        <ChevronRight className="ml-auto size-[20px] shrink-0 text-muted-foreground" />
      </Link>

      {/* 設定選單 */}
      <Card>
        <CardContent className="p-[8px]">
          <CurrencyPreferenceRow key={user.id} />
          <Separator />
          {items.map((item, i) => (
            <div key={item.href}>
              {i > 0 && <Separator />}
              <Link
                href={item.href}
                className="flex min-h-12 items-center gap-[12px] rounded-lg px-[12px] py-2 text-sm font-medium text-foreground transition-colors [overflow-wrap:anywhere] hover:bg-muted"
              >
                <item.icon className="size-[16px] shrink-0 text-primary" />
                {item.label}
                <ChevronRight className="ml-auto size-[16px] shrink-0 text-muted-foreground" />
              </Link>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* 旅行成就 + 年度回顧 + 登出（行動端無頂列導覽，這裡是主要進場點） */}
      <Card className="mt-6">
        <CardContent className="space-y-1 p-[8px]">
          <Button
            variant="ghost"
            className={menuAction}
            onClick={() => openPersonalPage('stats', ROUTES.STATS)}
          >
            <BarChart3 className="text-primary" />
            {tNav('stats')}
          </Button>
          <Button
            variant="ghost"
            className={menuAction}
            onClick={() => openPersonalPage('collections', ROUTES.COLLECTIONS)}
          >
            <Medal className="text-primary" />
            {tNav('collections')}
          </Button>
          <Button
            variant="ghost"
            className={menuAction}
            onClick={() => openPersonalPage('wrapped', ROUTES.WRAPPED)}
          >
            <Sparkles className="text-primary" />
            {tNav('wrapped')}
          </Button>
          <Button
            variant="ghost"
            className={menuAction + ' text-destructive hover:text-destructive'}
            onClick={handleLogout}
          >
            <LogOut />
            {tNav('logout')}
          </Button>
        </CardContent>
      </Card>

      {version}
    </div>
  );
}
