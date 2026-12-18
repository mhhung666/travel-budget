import { View, Text } from 'react-native';
import type { Connection } from '@travel-budget/contracts';
import { usePalette, Icon } from '@/components/ui';
import { useAppLocale } from '@/i18n/useMessages';
import { travelTimeMessages } from '@/i18n/travelTimeMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { spacing, typography } from '@/theme/tokens';

export function TravelLeg({
  connection,
  pass = false,
}: {
  connection?: Connection;
  pass?: boolean;
}) {
  const locale = useAppLocale();
  const t = travelTimeMessages[locale];
  const p = usePalette();
  if (!connection) return null;
  const { travelTime, departure, previousDay, from, buffer, overlap } = connection;
  const text = [typography.label, { color: p.muted, maxWidth: '100%' as const }];
  return (
    <View
      testID="travel-leg"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        columnGap: spacing.small,
        rowGap: spacing.tiny,
        ...(pass
          ? { paddingHorizontal: spacing.medium, paddingTop: spacing.compact }
          : { paddingVertical: spacing.tiny }),
      }}
    >
      {travelTime && (
        <>
          <Icon
            name={travelTime.mode === 'metro' || travelTime.mode === 'train' ? 'train' : 'map-pin'}
            color={p.ticket}
          />
          <Text style={[text, { color: p.ticket }]}>
            {t[travelTime.mode]}{' '}
            {formatIcuMessage(locale, t.minutes, { minutes: travelTime.minutes })}
          </Text>
        </>
      )}
      {from && pass && (
        <Text style={text}>{formatIcuMessage(locale, t.from, { title: from })}</Text>
      )}
      {departure && (
        <Text style={text}>
          {formatIcuMessage(locale, t.depart, {
            time: previousDay
              ? formatIcuMessage(locale, t.yesterday, { time: departure })
              : departure,
          })}
        </Text>
      )}
      {buffer !== null ? (
        <Text style={[text, { color: buffer <= 0 ? p.danger : p.ticket, fontWeight: '600' }]}>
          {buffer === 0
            ? t.noBuffer
            : formatIcuMessage(locale, buffer < 0 ? t.short : t.buffer, {
                minutes: Math.abs(buffer),
              })}
        </Text>
      ) : overlap > 0 ? (
        <Text style={[text, { color: p.danger, fontWeight: '600' }]}>
          {formatIcuMessage(locale, t.overlap, { minutes: overlap })}
        </Text>
      ) : null}
    </View>
  );
}
