'use client';

import { checkTabAccount } from '@/lib/sessionChange';
import { useExpectedAccount } from '@/components/providers/PrivateScope';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { getCurrentUser, updateProfile } from '@/actions';
import type { AuthUserWithCreatedAt } from '@/actions';
import { useQueryClient } from '@tanstack/react-query';
import { tripKeys } from '@/hooks/queries';
import { logger } from '@/lib/logger';

import { EmailChangeSection } from './EmailChangeSection';
import AvatarUploader from '@/components/AvatarUploader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AccountSettingsSkeleton } from '@/components/skeletons';

/**
 * 個人資料（/settings/account）：頭像、顯示名稱、變更 Email（原信箱核准和新信箱驗碼）。
 * 自 588 行的 settings 單頁拆出（UI/UX 重設計 5.5）。
 */
export function ProfileSection() {
  const t = useTranslations('settings');
  const expectedAccount = useExpectedAccount();
  const tCommon = useTranslations('common');
  const queryClient = useQueryClient();

  // 「我的」選單頁的頭像／名稱吃 useCurrentUser 快取，改完個資讓它失效。
  const invalidateCurrentUser = () =>
    queryClient.invalidateQueries({ queryKey: tripKeys.currentUser });

  const [user, setUser] = useState<AuthUserWithCreatedAt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(''), 3500);
    return () => clearTimeout(timer);
  }, [success]);

  const [displayName, setDisplayName] = useState('');
  const [updatingProfile, setUpdatingProfile] = useState(false);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const result = await getCurrentUser(expectedAccount, true).then(checkTabAccount);
        if (active && result.success && result.data) {
          setUser(result.data);
          setDisplayName(result.data.display_name);
        }
      } catch (error) {
        logger.error('獲取用戶資料失敗', error);
      } finally {
        if (active) setLoading(false);
      }
    }
    void read();
    return () => {
      active = false;
    };
  }, [attempt, expectedAccount]);

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = displayName.trim();
    if (!user || updatingProfile || !name || name === user.display_name) return;
    setError('');
    setSuccess('');
    setUpdatingProfile(true);

    try {
      const result = await updateProfile({ display_name: name }, expectedAccount).then(
        checkTabAccount
      );

      if (!result.success) {
        setError(t('errors.updateFailed'));
        return;
      }

      setSuccess(t('profile.updateSuccess'));
      setUser((previous) => previous && { ...previous, display_name: name });
      setDisplayName(name);
      invalidateCurrentUser();
    } catch {
      setError(t('errors.updateFailed'));
    } finally {
      setUpdatingProfile(false);
    }
  };

  if (loading) {
    return <AccountSettingsSkeleton />;
  }

  if (!user) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
        <AlertDescription>{t('errors.fetchUser')}</AlertDescription>
        <Button
          type="button"
          className="mt-3"
          variant="outline"
          onClick={() => {
            setLoading(true);
            setAttempt((value) => value + 1);
          }}
        >
          {tCommon('retry')}
        </Button>
      </Alert>
    );
  }

  return (
    <>
      {error && (
        <Alert variant="destructive" className="mb-6">
          <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {success && (
        <Alert variant="success" className="mb-6">
          <AlertTitle>{tCommon('successTitle')}</AlertTitle>
          <AlertDescription>{success}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="p-[min(1.5rem,5vw)]">
          <div className="mb-6">
            <AvatarUploader
              displayName={user.display_name || user.username}
              avatarUrl={user.avatar_url ?? null}
              onChange={(url) => {
                setUser((u) => (u ? { ...u, avatar_url: url } : u));
                invalidateCurrentUser();
              }}
            />
          </div>
          <form onSubmit={handleUpdateProfile} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="username">{t('profile.username')}</Label>
              <Input
                id="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={user.username}
                disabled
                className="bg-muted"
              />
              <p className="text-xs text-muted-foreground">{t('profile.usernameHelp')}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="displayName">{t('profile.displayName')}</Label>
              <Input
                id="displayName"
                autoComplete="nickname"
                value={displayName}
                disabled={updatingProfile}
                aria-describedby="displayNameHelp"
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
              <p id="displayNameHelp" className="text-sm text-muted-foreground">
                {t('profile.saveHint')}
              </p>
            </div>

            <div className="pt-2">
              <Button
                type="submit"
                disabled={
                  updatingProfile || !displayName.trim() || displayName.trim() === user.display_name
                }
                className="h-auto w-full whitespace-normal sm:w-auto"
              >
                {updatingProfile && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('profile.saveChanges')}
              </Button>
            </div>
          </form>

          <EmailChangeSection
            key={user.id}
            accountId={user.id}
            initialPending={user.pendingEmailChange}
            currentEmail={user.email || ''}
            onCurrent={(email) => {
              setUser((u) => (u ? { ...u, email } : u));
              void invalidateCurrentUser();
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
