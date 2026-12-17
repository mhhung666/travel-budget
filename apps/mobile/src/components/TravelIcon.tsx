import { View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { glyphs, type TravelGlyph } from '@travel-budget/icons';

export function TravelIcon({
  name,
  color,
  size = 22,
  tint,
}: {
  name: TravelGlyph;
  color: string;
  size?: number;
  tint?: string;
}) {
  const glyph = glyphs[name];
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      <Svg viewBox="0 0 32 32" width={size} height={size} fill="none">
        <G transform={name === 'tickets' ? 'rotate(-12 16 16)' : undefined}>
          {tint && (
            <Path
              d={glyph.tint}
              fillRule="evenodd"
              fill={tint}
              opacity={color === tint ? 0.25 : 0.45}
            />
          )}
          <Path
            d={glyph.line}
            stroke={color}
            strokeWidth={size >= 28 ? 1.9 : 2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </G>
      </Svg>
    </View>
  );
}
