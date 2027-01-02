'use client';

import { useTranslations } from 'next-intl';
import { FriendsSection } from '@/components/friends';

export default function FriendsSettingsPage() {
  const t = useTranslations('friends');
  return (
    <div className="container mx-auto max-w-2xl px-4 py-6 pb-8">
      <h1 className="mb-4 text-2xl font-bold">{t('title')}</h1>
      <FriendsSection />
    </div>
  );
}
