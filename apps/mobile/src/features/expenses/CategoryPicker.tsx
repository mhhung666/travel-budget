import { useState, type ReactNode } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { categoryGlyph } from '@travel-budget/icons';
import Svg, { Path } from 'react-native-svg';
import { Text } from '@/components/Text';
import { TravelIcon } from '@/components/TravelIcon';
import { usePalette } from '@/components/ui';
import { radius, spacing, typography } from '@/theme/tokens';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import type { Expense } from '@/api/contracts';
import { categoryLabel } from './rows';

export function CategoryLine({ code, children }: { code: string; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.small }}>
      <TravelIcon name={categoryGlyph(code)} color={p.text} tint={p.travelGold} />
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

type Code = Expense['category'];
export function CategoryPicker({
  codes,
  selected,
  disabled,
  onChange,
  testPrefix,
}: {
  codes: readonly Code[];
  selected: string | null;
  disabled: boolean;
  onChange: (code: Code) => void;
  testPrefix: string;
}) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const locale = useAppLocale();
  const p = usePalette();
  const t = useMessages();
  const slots = Math.floor(
    (width + 4) / ((locale === 'en' ? 114 : 62) * Math.max(1, fontScale) + 4)
  );
  const cols = slots >= 7 ? 7 : Math.max(1, Math.min(4, slots));
  return (
    <View
      onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: spacing.tiny,
      }}
    >
      {codes.map((code) => {
        const active = selected === code;
        const label = categoryLabel(code, t);
        const fg = disabled ? p.onDisabled : active ? p.onTicket : p.text;
        return (
          <Pressable
            key={code}
            testID={testPrefix + code}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: active, disabled }}
            disabled={disabled}
            onPress={() => onChange(code)}
            style={({ pressed }) => ({
              width: width ? Math.floor((width - spacing.tiny * (cols - 1)) / cols) : '24%',
              minHeight: 90,
              alignItems: 'center',
              justifyContent: 'center',
              paddingTop: spacing.medium,
              paddingBottom: spacing.small,
              paddingHorizontal: spacing.tiny,
              gap: spacing.small,
              borderRadius: radius.card,
              backgroundColor: disabled
                ? p.disabled
                : active
                  ? p.ticket
                  : pressed
                    ? p.selected
                    : 'transparent',
            })}
          >
            {active && (
              <>
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: spacing.tiny,
                    right: spacing.tiny,
                    borderRadius: radius.badge,
                    backgroundColor: fg,
                    width: 14,
                    height: 14,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Svg width={12} height={12} viewBox="0 0 12 12" accessible={false}>
                    <Path
                      d="M2 6l2.5 2.5L10 3"
                      stroke={disabled ? p.disabled : p.ticket}
                      strokeWidth={2}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                </View>
                {(['left', 'right'] as const).map((side) => (
                  <View
                    key={side}
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      [side]: 0,
                      top: '50%',
                      marginTop: -6,
                      borderTopLeftRadius: side === 'right' ? 6 : 0,
                      borderBottomLeftRadius: side === 'right' ? 6 : 0,
                      borderTopRightRadius: side === 'left' ? 6 : 0,
                      borderBottomRightRadius: side === 'left' ? 6 : 0,
                      width: 6,
                      height: 12,
                      backgroundColor: p.background,
                    }}
                  />
                ))}
              </>
            )}
            <TravelIcon
              name={categoryGlyph(code)}
              size={29}
              color={fg}
              tint={active || disabled ? fg : p.travelGold}
            />
            <Text
              style={{
                ...typography.label,
                fontWeight: active ? '700' : '500',
                textAlign: 'center',
                color: fg,
              }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
