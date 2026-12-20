import { ActivityIndicator, View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { TravelIcon } from './TravelIcon';
import { sizing } from '@/theme/tokens';

export type IconName =
  | 'ledger'
  | 'record'
  | 'wallet'
  | 'luggage'
  | 'copy'
  | 'trips'
  | 'stats'
  | 'bell'
  | 'plane'
  | 'bed'
  | 'car'
  | 'train'
  | 'utensils'
  | 'shopping-bag'
  | 'sparkles'
  | 'ticket'
  | 'receipt'
  | 'camera'
  | 'more'
  | 'menu'
  | 'map'
  | 'postcard'
  | 'layers'
  | 'calendar'
  | 'map-pin'
  | 'plus'
  | 'user'
  | 'chevron-left'
  | 'chevron-right'
  | 'user-plus'
  | 'check'
  | 'alert'
  | 'info'
  | 'spinner';

type Segment = readonly [number, number, number, number];
const paths: Partial<Record<IconName, readonly Segment[]>> = {
  bell: [
    [10, 1, 10, 3],
    [5, 9, 4, 13],
    [15, 9, 16, 13],
    [4, 13, 2, 15],
    [16, 13, 18, 15],
    [2, 15, 18, 15],
    [8, 18, 12, 18],
  ],
  plane: [
    [2, 10, 18, 10],
    [18, 10, 14, 6],
    [18, 10, 14, 14],
    [8, 10, 4, 3],
    [8, 10, 4, 17],
    [3, 10, 1, 6],
  ],
  menu: [
    [3, 5, 17, 5],
    [3, 10, 17, 10],
    [3, 15, 17, 15],
  ],
  'map-pin': [
    [6, 12, 10, 18],
    [10, 18, 14, 12],
  ],
  plus: [
    [3, 10, 17, 10],
    [10, 3, 10, 17],
  ],
  'chevron-left': [
    [12, 4, 6, 10],
    [6, 10, 12, 16],
  ],
  'chevron-right': [
    [7, 4, 13, 10],
    [13, 10, 7, 16],
  ],
  'user-plus': [
    [14, 8, 20, 8],
    [17, 5, 17, 11],
  ],
  check: [
    [3, 10, 8, 15],
    [8, 15, 17, 5],
  ],
  alert: [
    [10, 2, 1, 18],
    [1, 18, 19, 18],
    [19, 18, 10, 2],
    [10, 7, 10, 11],
  ],
  info: [[10, 9, 10, 14]],
};

const travelNames = {
  trips: 'trips',
  map: 'map',
  stats: 'stats',
  bed: 'accommodation',
  train: 'transportation',
  utensils: 'food',
  'shopping-bag': 'shopping',
  sparkles: 'entertainment',
  ticket: 'tickets',
  receipt: 'other',
} as const;

// Keep action symbols distinct from category glyphs (notably “other”).
const actions = {
  car: 'M4 10l2.3-6h11.4l2.3 6m-16 0h16l2 3v5H2v-5l2-3Zm1 8v2m14-2v2M5 14h2m10 0h2',
  postcard:
    'M4 4.5h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2ZM12.5 8v8m3-8.5h3v3h-3zM4 16l3.5-5 3 4m5-1h3m-3 2.5h2',
  layers: 'M2 8L12 3l10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  calendar:
    'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M8 14h2m4 0h2m-8 3h2',
  ledger:
    'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 0v18m3.5-13h5m-5 4h3.5',
  record:
    'M5 3l2.3 1.6L9.6 3 12 4.6 14.4 3l2.3 1.6L19 3v18l-2.3-1.6-2.3 1.6L12 19.4 9.6 21l-2.3-1.6L5 21V3Zm3.5 6h7m-7 4h7m-7 4h3',
  wallet:
    'M3 7.5 16 3a1 1 0 0 1 1.4 1v3M4.8 7H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a1 1 0 0 1 1-1Zm16 5h-4.2a2 2 0 0 0 0 4h4.2',
  luggage:
    'M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M6 6h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm2 0v14m8-14v14m-9 0v2m10-2v2',
  copy: 'M8 8h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V8Zm7-3a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2',
};

/** Decorative native outlines: their owning control supplies the translated accessible label. */
export function Icon({ name, color }: { name: IconName; color: string }) {
  if (Object.hasOwn(actions, name))
    return (
      <Svg
        accessible={false}
        pointerEvents="none"
        width={sizing.icon}
        height={sizing.icon}
        viewBox="0 0 24 24"
      >
        <Path
          d={actions[name as keyof typeof actions]}
          stroke={color}
          fill="none"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  if (Object.hasOwn(travelNames, name))
    return (
      <TravelIcon
        name={travelNames[name as keyof typeof travelNames]}
        color={color}
        tint={color}
        size={sizing.icon}
      />
    );
  const stroke = sizing.iconStroke;
  const outline = (style: ViewStyle) => (
    <View style={[{ position: 'absolute', borderWidth: stroke, borderColor: color }, style]} />
  );
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width: sizing.icon, height: sizing.icon, flexShrink: 0 }}
    >
      {name === 'spinner' ? (
        <ActivityIndicator size="small" color={color} style={{ width: 20, height: 20 }} />
      ) : (
        <>
          {name === 'bell' &&
            outline({
              left: 4,
              top: 2,
              width: 12,
              height: 8,
              borderTopLeftRadius: 6,
              borderTopRightRadius: 6,
              borderBottomWidth: 0,
            })}
          {name === 'more' &&
            [4, 10, 16].map((x) => (
              <View
                key={x}
                style={{
                  position: 'absolute',
                  left: x - 1,
                  top: 9,
                  width: 3,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor: color,
                }}
              />
            ))}
          {(paths[name] ?? []).map(([x1, y1, x2, y2], index) => {
            const width = Math.hypot(x2 - x1, y2 - y1);
            return (
              <View
                key={index}
                style={{
                  position: 'absolute',
                  left: (x1 + x2 - width) / 2,
                  top: (y1 + y2 - stroke) / 2,
                  width,
                  height: stroke,
                  borderRadius: stroke / 2,
                  backgroundColor: color,
                  transform: [{ rotate: `${(Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI}deg` }],
                }}
              />
            );
          })}
          {name === 'map-pin' && (
            <>
              {outline({ left: 4, top: 1, width: 12, height: 12, borderRadius: 6 })}
              {outline({ left: 8, top: 5, width: 4, height: 4, borderRadius: 2 })}
            </>
          )}
          {name === 'camera' && (
            <>
              {outline({ left: 1, top: 5, width: 18, height: 13, borderRadius: 3 })}
              {outline({ left: 6, top: 1, width: 8, height: 6, borderRadius: 2 })}
              {outline({ left: 6, top: 8, width: 8, height: 8, borderRadius: 4 })}
            </>
          )}
          {(name === 'user' || name === 'user-plus') && (
            <>
              {outline({ left: 6, top: 1, width: 8, height: 8, borderRadius: 4 })}
              {outline({
                left: 3,
                top: 12,
                width: 14,
                height: 7,
                borderTopLeftRadius: 7,
                borderTopRightRadius: 7,
                borderBottomWidth: 0,
              })}
            </>
          )}
          {name === 'info' && outline({ left: 1, top: 1, width: 18, height: 18, borderRadius: 9 })}
          {(name === 'info' || name === 'alert') && (
            <View
              style={{
                position: 'absolute',
                left: 9,
                top: name === 'info' ? 5 : 14,
                width: stroke,
                height: stroke,
                borderRadius: stroke / 2,
                backgroundColor: color,
              }}
            />
          )}
        </>
      )}
    </View>
  );
}
