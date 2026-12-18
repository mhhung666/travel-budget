import type { Ref } from 'react';
import { Image, Text, View, type TextInstance } from 'react-native';
import { usePalette } from '@/components/ui';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { listClockDate } from '@/i18n/format';
import { InboxBell } from '@/features/notifications/InboxBell';
import { sizing, spacing, typography } from '@/theme/tokens';
import { useTripClock } from './queries';

export function TripsHeader({ heading }: { heading: Ref<TextInstance> }) {
  const p = usePalette();
  const t = useMessages();
  return (
    <View
      style={{
        backgroundColor: p.surface,
        borderBottomColor: p.border,
        borderBottomWidth: sizing.border,
      }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 640,
          alignSelf: 'center',
          minHeight: 56,
          paddingLeft: spacing.medium,
          paddingRight: spacing.small,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.compact,
        }}
      >
        <Image
          source={require('../../../assets/images/brand-mascot.png')}
          accessible={false}
          resizeMode="contain"
          style={{ width: 32, height: 32 }}
        />
        <Text
          ref={heading}
          accessibilityRole="header"
          style={{ flex: 1, color: p.text, fontSize: 18, lineHeight: 26, fontWeight: '700' }}
        >
          {t.trips}
        </Text>
        <InboxBell />
      </View>
    </View>
  );
}

// Isolate the minute tick from the virtualized list and render the device's calendar day.
export function TripListClock() {
  const now = useTripClock();
  const locale = useAppLocale();
  const p = usePalette();
  const date = listClockDate(now, locale);
  return (
    <Text
      testID="trips-clock"
      style={[
        typography.label,
        {
          fontWeight: '500',
          flexGrow: 1,
          flexBasis: 110,
          maxWidth: '100%',
          color: p.muted,
          fontVariant: ['tabular-nums'],
        },
      ]}
    >
      {date}{' '}
      <Text style={{ color: p.text, fontWeight: '600' }}>{now.toTimeString().slice(0, 5)}</Text>
    </Text>
  );
}
