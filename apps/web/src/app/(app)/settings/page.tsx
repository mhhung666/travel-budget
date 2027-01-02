'use client';
import { useContext, type ReactNode } from 'react';
import { PageNavigation } from '@/components/layout/PageNavigation';
import { usePageLoading } from '@/hooks/usePageLoading';
import { QueryFeedback } from '@/components/common/QueryFeedback';
import { SettingsMenuSkeleton } from '@/components/skeletons';
import { GuideLinks } from '@/components/home/GuideLinks';
import { OfflineVersion } from '@/components/pwa/OfflineVersion';
import { CurrencyPreferenceRow } from '@/components/settings/CurrencyPreferenceRow';

import {
  BarChart3,
  Bot,
  Bell,
  ChevronRight,
  Lock,
  MonitorSmartphone,
  LogOut,
  Medal,
  Palette,
  Sparkles,
  TriangleAlert,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { useCurrentUser } from '@/hooks/queries';
import { useLogoutFlow } from '@/hooks/useLogoutFlow';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import { trackNavigation, type NavigationTarget } from '@/lib/navigationEvents';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

const menuAction =
  'h-auto min-h-12 w-full justify-start gap-[12px] whitespace-normal px-[12px] text-left [overflow-wrap:anywhere] [&_svg]:size-[16px]';

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-5">
      <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{title}</h2>
      <Card>
        <CardContent className="divide-y divide-border p-[8px]">{children}</CardContent>
      </Card>
    </section>
  );
}

function MenuLink({
  icon: Icon,
  href,
  label,
  hint,
}: {
  icon: LucideIcon;
  href: string;
  label: string;
  hint?: string;
}) {
  // Avoid speculative requests for network-only account pages.
  const destructive = href === ROUTES.SETTINGS_DELETE_ACCOUNT;
  const privatePage =
    destructive || href === ROUTES.SETTINGS_ASSISTANTS || href === ROUTES.SETTINGS_SESSIONS;
  return (
    <Link
      href={href}
      prefetch={privatePage ? false : undefined}
      className={cn(
        'flex min-h-12 items-center gap-[12px] rounded-lg px-[12px] py-2 text-sm font-medium transition-colors [overflow-wrap:anywhere] hover:bg-muted',
        destructive && 'font-semibold text-destructive'
      )}
    >
      <Icon className={cn('size-[16px] shrink-0', !destructive && 'text-primary')} aria-hidden />
      {hint ? (
        <span>
          {label}
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{hint}</span>
        </span>
      ) : (
        label
      )}
      <ChevronRight className="ml-auto size-[16px] shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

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

  return (
    <div className="container mx-auto max-w-2xl px-[16px] py-6 pb-8 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
      <Group title={t('accountSecurity')}>
        <Link
          href={ROUTES.SETTINGS_ACCOUNT}
          className="flex items-center gap-[12px] rounded-lg p-[12px] transition-colors hover:bg-muted"
        >
          <Avatar className="size-[48px] shrink-0">
            <AvatarImage src={user.avatar_url ?? ''} alt="" />
            <AvatarFallback className="bg-primary text-lg text-primary-foreground" aria-hidden>
              {(user.display_name || user.username || '?').charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="min-w-0">
              <span className="block text-base font-medium text-foreground">
                {user.display_name}
              </span>
              <span className="block text-sm text-muted-foreground">@{user.username}</span>
            </span>
            <span className="text-sm font-medium text-primary">{t('profile.title')}</span>
          </span>
          <ChevronRight className="size-[16px] shrink-0 text-muted-foreground" aria-hidden />
        </Link>
        <MenuLink icon={Lock} label={t('password.title')} href={ROUTES.SETTINGS_SECURITY} />
        <MenuLink
          icon={MonitorSmartphone}
          label={t('sessions.title')}
          href={ROUTES.SETTINGS_SESSIONS}
        />
        <MenuLink icon={Bot} label={tAssistants('entry')} href={ROUTES.SETTINGS_ASSISTANTS} />
        <MenuLink
          icon={TriangleAlert}
          label={t('deletion.title')}
          href={ROUTES.SETTINGS_DELETE_ACCOUNT}
        />
      </Group>
      <Group title={t('preferences')}>
        <CurrencyPreferenceRow key={user.id} />
        <MenuLink
          icon={Bell}
          label={t('notifications.title')}
          href={ROUTES.SETTINGS_NOTIFICATIONS}
        />
        <MenuLink icon={Palette} label={t('appearance.title')} href={ROUTES.SETTINGS_APPEARANCE} />
      </Group>
      <Group title={t('more')}>
        <MenuLink
          icon={Users}
          label={tFriends('title')}
          hint={tFriends('value')}
          href={ROUTES.SETTINGS_FRIENDS}
        />
        <Button
          variant="ghost"
          className={menuAction}
          onClick={() => openPersonalPage('stats', ROUTES.STATS)}
        >
          <BarChart3 className="text-primary" aria-hidden />
          {tNav('stats')}
        </Button>
        <Button
          variant="ghost"
          className={menuAction}
          onClick={() => openPersonalPage('collections', ROUTES.COLLECTIONS)}
        >
          <Medal className="text-primary" aria-hidden />
          {tNav('collections')}
        </Button>
        <Button
          variant="ghost"
          className={menuAction}
          onClick={() => openPersonalPage('wrapped', ROUTES.WRAPPED)}
        >
          <Sparkles className="text-primary" aria-hidden />
          {tNav('wrapped')}
        </Button>
      </Group>
      <Button
        variant="outline"
        className="mt-6 h-auto min-h-12 w-full whitespace-normal text-destructive hover:text-destructive"
        onClick={handleLogout}
      >
        <LogOut aria-hidden />
        {tNav('logout')}
      </Button>
      {version}
      <div className="flex flex-wrap justify-center gap-x-5 text-sm text-muted-foreground [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a:hover]:underline">
        <GuideLinks />
      </div>
    </div>
  );
}
