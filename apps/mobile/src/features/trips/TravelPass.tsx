import type { ReactNode } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { skyline } from '@travel-budget/icons';
import { usePalette } from '@/components/ui';
import { radius, spacing, typography } from '@/theme/tokens';

export function Skyline() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 184 172" preserveAspectRatio="xMaxYMax meet">
      <G fill="none" stroke="#ace5cb" strokeLinecap="round">
        <Path d={skyline.arcs} strokeDasharray="2 4" opacity={0.33} />
        <Path d={skyline.hills} fill="#ace5cb" stroke="none" opacity={0.12} />
        <Circle cx={132} cy={59} r={32} fill="#ffcf85" stroke="none" />
        <Path d={skyline.clouds} opacity={0.78} />
        <Path d={skyline.tower} strokeWidth={1.25} strokeLinejoin="round" />
        <Path d={skyline.buildings} fill="#ace5cb" stroke="none" opacity={0.56} />
        <Path d={skyline.foreground} fill="#ace5cb" stroke="none" opacity={0.28} />
        <Path d={skyline.bridge} strokeWidth={1.35} opacity={0.8} />
        <Path d={skyline.birds} strokeWidth={1.6} />
      </G>
    </Svg>
  );
}

export function TravelPass({
  label,
  value,
  title,
  children,
  leg,
}: {
  label: string;
  value?: string | null;
  title: string;
  children: ReactNode;
  leg?: ReactNode;
}) {
  const p = usePalette();
  const { fontScale, width } = useWindowDimensions();
  const wide = fontScale > 1.25 || width < 350 || (value?.length ?? 0) > 10;
  return (
    <View
      style={{
        overflow: 'hidden',
        borderRadius: 20,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface,
      }}
    >
      <View
        style={{
          minHeight: 162,
          justifyContent: 'center',
          paddingHorizontal: spacing.medium,
          paddingVertical: spacing.large,
          backgroundColor: '#095247',
        }}
      >
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={{ position: 'absolute', inset: 0 }}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="journey" x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0" stopColor="#126555" />
                <Stop offset="1" stopColor="#063f3a" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#journey)" />
          </Svg>
          <View
            style={{
              position: 'absolute',
              right: 0,
              bottom: 0,
              width: wide ? '32%' : '46%',
              height: '100%',
              maxWidth: 210,
              opacity: wide ? 0.35 : 1,
            }}
          >
            <Skyline />
          </View>
        </View>
        <View style={{ maxWidth: wide ? '85%' : '59%', gap: spacing.tiny }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.small }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#ffd28b' }} />
            <Text
              style={[typography.label, { color: '#c1f2db', fontWeight: '600', flexShrink: 1 }]}
            >
              {label}
            </Text>
          </View>
          {!!value && (
            <Text
              style={{
                fontSize: value.length > 5 ? 30 : 44,
                fontVariant: ['tabular-nums'],
                fontWeight: '600',
                letterSpacing: -1,
                color: '#fffdf8',
              }}
            >
              {value}
            </Text>
          )}
          <Text style={[typography.section, { fontWeight: '600', color: '#fffdf8' }]}>{title}</Text>
        </View>
      </View>
      <View pointerEvents="none">
        {([-1, 1] as const).map((side) => (
          <View
            key={side}
            style={{
              position: 'absolute',
              top: -8,
              ...(side === 1 ? { right: -8 } : { left: -8 }),
              width: 16,
              height: 16,
              borderRadius: radius.badge,
              backgroundColor: p.background,
            }}
          />
        ))}
      </View>
      {leg}
      <View
        style={{
          padding: spacing.medium,
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: spacing.compact,
        }}
      >
        {children}
      </View>
    </View>
  );
}
