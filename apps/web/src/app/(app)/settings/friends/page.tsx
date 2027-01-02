'use client';

import { useTranslations } from 'next-intl';
import { SettingsSubpage } from '@/components/settings';
import { FriendsSection } from '@/components/friends';

export default function FriendsSettingsPage() {
  const t = useTranslations('friends');
  return (
    <SettingsSubpage title={t('title')}>
      <FriendsSection />
    </SettingsSubpage>
  );
}
