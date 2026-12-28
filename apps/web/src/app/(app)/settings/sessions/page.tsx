'use client';

import { useTranslations } from 'next-intl';
import { SettingsSubpage } from '@/components/settings/SettingsSubpage';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { SessionList } from '@/components/settings/SessionList';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

export default function SessionsPage() {
  const t = useTranslations('settings.sessions');
  const account = useExpectedAccount();
  const online = useOnlineStatus();
  return (
    <SettingsSubpage title={t('title')}>
      {online && account ? (
        <SessionList key={account} account={account} />
      ) : (
        <p role="status">{t(online ? 'signedOut' : 'offline')}</p>
      )}
    </SettingsSubpage>
  );
}
