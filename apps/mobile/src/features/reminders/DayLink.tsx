import { createContext, useContext } from 'react';
import { router } from 'expo-router';
import { Action } from '@/components/ui';
import { useAppLocale } from '@/i18n/useMessages';
import { dayReminderMessages } from '@/i18n/dayReminderMessages';
import type { DayController } from './controller';

export const DayContext = createContext<DayController | null>(null);

export function DayLink({ tripId }: { tripId?: string }) {
  const controller = useContext(DayContext);
  const t = dayReminderMessages[useAppLocale()];
  if (!controller) return null;
  return (
    <Action
      testID="day-settings"
      label={t.title}
      variant="ghost"
      icon="bell"
      onPress={() => router.push({ pathname: '/day', params: tripId ? { id: tripId } : {} })}
    />
  );
}
