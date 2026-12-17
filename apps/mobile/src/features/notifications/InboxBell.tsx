import { useState } from 'react';
import { Pressable } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { unreadCountSchema } from '@travel-budget/contracts';
import { Icon, usePalette } from '@/components/ui';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { useOnline } from '@/providers/useOnline';
import { useAppLocale } from '@/i18n/useMessages';
import { inboxMessages } from '@/i18n/inboxMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { sizing, radius, spacing, typography } from '@/theme/tokens';
import { badgeKey, inboxPath } from './inbox';

export function InboxBell() {
  const { manager, user, status } = useAuth();
  const locale = useAppLocale();
  const t = inboxMessages[locale];
  const online = useOnline();
  const focused = useIsFocused();
  const [highlight, setHighlight] = useState(false);
  const p = usePalette();
  const query = useQuery({
    queryKey: badgeKey(manager, user?.id),
    enabled: status === 'signedIn' && !!user && online && focused,
    queryFn: ({ signal }) =>
      manager.requestAs(user!.id, inboxPath + '/unread-count', unreadCountSchema, { signal }),
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: 'always',
  });
  const count = online && !query.isError ? (query.data?.count ?? 0) : 0;
  return (
    <Pressable
      testID="inbox-bell"
      accessibilityRole="button"
      accessibilityLabel={
        count ? t.title + ' · ' + formatIcuMessage(locale, t.count, { count }) : t.title
      }
      onFocus={() => setHighlight(true)}
      onBlur={() => setHighlight(false)}
      onPress={() => router.push('/inbox')}
      style={({ pressed }) => ({
        minHeight: sizing.touch,
        minWidth: sizing.touch,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: spacing.tiny,
        paddingHorizontal: spacing.small,
        borderRadius: radius.control,
        backgroundColor: pressed || count ? p.selected : p.surface,
        borderWidth: 2,
        borderColor: highlight ? p.focus : 'transparent',
      })}
    >
      <Icon name="bell" color={p.primary} />
      {count > 0 && (
        <Text style={[typography.label, { fontWeight: '700', color: p.text }]}>
          {count > 99 ? '99+' : count}
        </Text>
      )}
    </Pressable>
  );
}
