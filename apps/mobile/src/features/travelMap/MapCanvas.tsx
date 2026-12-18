import { lazy, Suspense, useMemo, useState } from 'react';
import { Animated, PanResponder, Pressable, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, Path, Defs, RadialGradient, Stop } from 'react-native-svg';
import {
  atlasPath,
  fitMap,
  layoutMapPins,
  moveMap,
  projectPoint,
  type MapFrame,
  type MapPlace,
} from '@travel-budget/companion';
import { land } from '@travel-budget/companion/land';
import { Text } from '@/components/Text';
import { Icon, usePalette } from '@/components/ui';
import { formatIcuMessage } from '@/i18n/icu';
import { useAppLocale } from '@/i18n/useMessages';
import { mapMessages } from '@/i18n/mapMessages';
import { radius, sizing, typography } from '@/theme/tokens';
import type { mapModel } from './model';

const MapRegions = lazy(() => import('./MapRegions'));

function touchDistance(event: GestureResponderEvent) {
  const [a, b] = event.nativeEvent.touches;
  return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
}

function useMapGesture(frame: MapFrame, change: (f: MapFrame) => void) {
  const [offset] = useState(() => new Animated.ValueXY());
  const [zoom] = useState(() => new Animated.Value(1));
  const handlers = useMemo(
    () => gestureHandlers(frame, change, offset, zoom),
    [frame, change, offset, zoom]
  );
  return { handlers, transform: [...offset.getTranslateTransform(), { scale: zoom }] };
}

function gestureHandlers(
  frame: MapFrame,
  change: (f: MapFrame) => void,
  offset: Animated.ValueXY,
  zoom: Animated.Value
) {
  let start = 0,
    ratio = 1,
    dx = 0,
    dy = 0;
  const reset = () => {
    offset.setValue({ x: 0, y: 0 });
    zoom.setValue(1);
  };
  return PanResponder.create({
    onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length > 1,
    onMoveShouldSetPanResponderCapture: (e, g) =>
      e.nativeEvent.touches.length > 1 || Math.abs(g.dx) + Math.abs(g.dy) > 8,
    onPanResponderGrant: (e) => {
      start = touchDistance(e);
      ratio = 1;
      dx = 0;
      dy = 0;
    },
    onPanResponderMove: (e, g) => {
      const distance = touchDistance(e);
      if (distance) {
        if (!start) start = distance;
        ratio = Math.max(0.35, Math.min(distance / start, 4));
        zoom.setValue(ratio);
      }
      dx = g.dx;
      dy = g.dy;
      offset.setValue({ x: dx, y: dy });
    },
    onPanResponderRelease: () => {
      reset();
      change(moveMap(frame, dx, dy, ratio));
    },
    onPanResponderTerminate: reset,
    onPanResponderTerminationRequest: () => false,
  }).panHandlers;
}

function Density({
  frame,
  pins,
  weight,
}: {
  frame: MapFrame;
  pins: MapPlace[];
  weight: (p: MapPlace) => number;
}) {
  const p = usePalette();
  const max = Math.max(1, ...pins.map(weight));
  return (
    <>
      <Defs>
        <RadialGradient id="density" cx="50%" cy="50%" r="50%">
          <Stop offset="0%" stopColor={p.mapDot} stopOpacity={1} />
          <Stop offset="100%" stopColor={p.mapDot} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      {pins.map((place) => {
        const { x, y } = projectPoint(place, frame);
        const n = weight(place) / max;
        return (
          <Circle
            key={place.key}
            cx={x}
            cy={y}
            r={24 + 20 * n}
            fill="url(#density)"
            opacity={0.43 + 0.57 * n}
          />
        );
      })}
    </>
  );
}

type Model = ReturnType<typeof mapModel>;
type Props = {
  width: number;
  height: number;
  data: Model;
  pins: MapPlace[];
  selected?: string;
  onSelect: (keys: string[]) => void;
};
export function MapCanvas({ width, height, data, pins, selected, onSelect }: Props) {
  const palette = usePalette(),
    locale = useAppLocale(),
    t = mapMessages[locale];
  const initial = useMemo(() => fitMap(pins, width, height, 64, 34), [pins, width, height]);
  const [frame, change] = useState(initial);
  const { handlers, transform } = useMapGesture(frame, change);
  const d = useMemo(() => atlasPath(land, frame), [frame]);
  const target = selected ? pins.find((place) => place.key === selected) : undefined;
  const [lastSelection, setLastSelection] = useState(selected);
  if (lastSelection !== selected) {
    setLastSelection(selected);
    if (target) {
      const { x, y } = projectPoint(target, frame);
      if (x < 70 || x > width - 50 || y < 66 || y > height - 66)
        change(moveMap(frame, width / 2 - x, height / 2 - y));
    }
  }
  const markers = layoutMapPins(pins, (p) => projectPoint(p, frame), width, height, selected, [
    { x: 31, y: 58, w: 62, h: 116 },
    { x: width - 31, y: 32, w: 62, h: 64 },
  ]);
  const control = (action: 'in' | 'out' | 'reset', top: number) => (
    <Pressable
      key={action}
      testID={'map-' + action}
      accessibilityRole="button"
      accessibilityLabel={t[action]}
      onPress={() => {
        change(
          action === 'reset' ? initial : moveMap(frame, 0, 0, action === 'in' ? 1.65 : 1 / 1.65)
        );
      }}
      style={({ pressed }) => ({
        position: 'absolute',
        top,
        ...(action === 'reset' ? { right: 8 } : { left: 8 }),
        width: sizing.touch,
        height: sizing.touch,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.control,
        backgroundColor: pressed ? palette.selected : palette.surface,
        borderColor: palette.border,
        borderWidth: 1,
      })}
    >
      {action === 'reset' ? (
        <Icon name="map" color={palette.primary} />
      ) : (
        <Text style={{ fontSize: 24, lineHeight: 28, color: palette.mapInk }}>
          {action === 'in' ? '+' : '−'}
        </Text>
      )}
    </Pressable>
  );
  return (
    <View
      testID="atlas"
      style={{
        width,
        height,
        backgroundColor: palette.sea,
        borderRadius: radius.card,
        overflow: 'hidden',
      }}
    >
      <View {...handlers}>
        <Animated.View style={{ width, height, transform }}>
          <Svg width={width} height={height} accessible={false} pointerEvents="none">
            {!!d && (
              <Path
                d={d}
                fillRule="evenodd"
                fill={palette.land}
                stroke={palette.shore}
                strokeWidth={0.75}
              />
            )}
            {data.layer === 'countries' && (
              <Suspense fallback={null}>
                <MapRegions frame={frame} past={data.past} planned={data.plannedOnly} />
              </Suspense>
            )}
            {data.layer === 'density' && <Density frame={frame} pins={pins} weight={data.weight} />}
          </Svg>
          {data.layer !== 'density' &&
            markers.map((pin) => {
              const { place, members, side, labelWidth } = pin;
              const active = place.key === selected;
              const group = members.length > 1 && !active;
              const name = place.name || t.unnamed;
              const color = place.planned ? palette.travelGold : palette.mapDot;
              const size = group ? 32 : active ? 20 : 14;
              const label = group
                ? formatIcuMessage(locale, t.nearby, { count: members.length })
                : name;
              return (
                <Pressable
                  key={place.key}
                  testID={'map-pin-' + place.key}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: active }}
                  onPress={() =>
                    onSelect(active ? [place.key] : members.map((member) => member.key))
                  }
                  style={{
                    position: 'absolute',
                    left: pin.x - 22,
                    top: pin.y - 22,
                    width: 44,
                    height: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: active ? 2 : 1,
                  }}
                >
                  {active && (
                    <View
                      style={{
                        position: 'absolute',
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        backgroundColor: color,
                        opacity: 0.18,
                      }}
                    />
                  )}
                  <View
                    style={{
                      width: size,
                      height: size,
                      borderRadius: size / 2,
                      borderColor: place.planned && !group ? color : palette.onPrimary,
                      borderStyle: place.planned && !group ? 'dashed' : 'solid',
                      borderWidth: 2,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: place.planned && !group ? palette.surface : color,
                    }}
                  >
                    {group && (
                      <Text style={{ color: palette.onPrimary, fontWeight: '700', fontSize: 13 }}>
                        {members.length}
                      </Text>
                    )}
                    {active && (
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: place.planned ? color : palette.onPrimary,
                        }}
                      />
                    )}
                  </View>
                  {side !== 'none' && (
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        width: labelWidth,
                        left: (44 - labelWidth) / 2,
                        top: side === 'above' ? -20 : 41,
                        alignItems: 'center',
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          typography.meta,
                          {
                            backgroundColor: active ? color : palette.land,
                            color: active ? palette.onPrimary : palette.mapInk,
                            fontSize: 13,
                            fontWeight: '700',
                            borderRadius: 6,
                            overflow: 'hidden',
                            paddingHorizontal: 4,
                            paddingVertical: 2,
                          },
                        ]}
                      >
                        {name}
                        {place.tripIds.length > 1 ? ' ×' + place.tripIds.length : ''}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
        </Animated.View>
      </View>
      {control('in', 8)}
      {control('out', 59)}
      {control('reset', 8)}
      <Text
        accessible={false}
        style={{ position: 'absolute', bottom: 5, right: 8, color: palette.mapInk, fontSize: 10 }}
      >
        Natural Earth
      </Text>
    </View>
  );
}
