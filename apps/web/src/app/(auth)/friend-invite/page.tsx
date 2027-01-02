'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { UserRoundPlus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { useFriendLookup } from '@/hooks/queries/useFriends';
import { useFriendFeedback } from '@/components/friends/friendFeedback';
import { FriendIdentity } from '@/components/friends/FriendIdentity';
import { AddFriendButton } from '@/components/friends/AddFriendButton';
import LoginForm from '@/components/login/LoginForm';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function Preview({ code }: { code: string }) {
  const { t, explain } = useFriendFeedback();
  const common = useTranslations('common');
  const { mutate, data, isError, error } = useFriendLookup();
  useEffect(() => {
    mutate({ code });
  }, [mutate, code]);
  if (isError)
    return (
      <div className="space-y-3">
        <p role="alert">{explain(error)}</p>
        <Button type="button" variant="outline" onClick={() => mutate({ code })}>
          {common('retry')}
        </Button>
      </div>
    );
  if (!data) return <Skeleton className="h-24" />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <FriendIdentity user={data} />
        <AddFriendButton targetUserId={data.id} code={code} />
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{t('rules')}</p>
    </div>
  );
}

// The fragment is never part of a GET, referrer, analytics URL or login query.
// Render the standard login/registration flow in place so the invitation survives sign-in.
export default function FriendInvitePage() {
  const t = useTranslations('friends');
  const login = useTranslations('auth.login');
  const account = useExpectedAccount();
  const code = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => null
  );
  const valid = code && /^[A-Za-z0-9_-]{43}$/.test(code);
  return (
    <main className="mx-auto flex min-h-svh max-w-lg flex-col justify-center px-4 py-8 [overflow-wrap:anywhere]">
      <div className="space-y-4 rounded-2xl border bg-card p-[min(6vw,2rem)] shadow-sm">
        <h1 className="flex items-center gap-3 text-xl font-semibold">
          <UserRoundPlus aria-hidden className="size-6 shrink-0 text-primary" />
          {t('inviteTitle')}
        </h1>
        {code === null ? (
          <Skeleton className="h-20" />
        ) : !valid ? (
          <p role="alert">{t('errors.INVITATION_INVALID')}</p>
        ) : account ? (
          <Preview key={code} code={code} />
        ) : (
          <p>{t('loginHint')}</p>
        )}
        {account ? (
          <Button variant="outline" asChild className="w-full">
            <Link href={ROUTES.SETTINGS_FRIENDS}>{t('manage')}</Link>
          </Button>
        ) : (
          <Button variant="ghost" asChild className="w-full">
            <Link href={ROUTES.HOME}>{login('backToHome')}</Link>
          </Button>
        )}
      </div>
      {valid && !account && <LoginForm hideBackToHome friendInvite />}
    </main>
  );
}
