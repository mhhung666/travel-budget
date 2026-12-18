import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { SvgXml, type Svg } from 'react-native-svg';
import type { MapTrip } from '@travel-budget/contracts';
import { postcardSvg } from '@travel-budget/companion/postcard';
import { ScreenFrame } from '@/components/frame';
import { Text } from '@/components/Text';
import { NavigationMenu } from '@/components/NavigationMenu';
import { usePalette, Action, Icon, Notice } from '@/components/ui';
import { mapMessages } from '@/i18n/mapMessages';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { spacing, radius, sizing, typography } from '@/theme/tokens';
import { makeCards } from './model';
import { exportPostcard } from './exportPostcard';
type Props = { trips: MapTrip[]; year: number | null; today: string; close: () => void };

export function PostcardViewer({ trips, year, today, close }: Props) {
  const p = usePalette(),
    common = useMessages(),
    locale = useAppLocale(),
    t = mapMessages[locale];
  const cards = useMemo(() => makeCards(trips, today), [trips, today]);
  const [selected, pick] = useState(year);
  const [playing, play] = useState(false);
  const [saving, save] = useState(false);
  const [error, fail] = useState(false);
  const svg = useRef<Svg>(null);
  const dimensions = useWindowDimensions();
  const width = Math.floor(
    Math.min(454, dimensions.width - spacing.medium * 2, dimensions.height * 0.48)
  );
  // iOS exports the view at screen scale. Size the wrapper in points and use
  // percentages for the SVG, which would otherwise truncate fractional heights.
  const nativeWidth = Platform.OS === 'ios' ? 1200 / dimensions.scale : width;
  const index = cards.some((c) => c.year === selected)
    ? cards.findIndex((c) => c.year === selected)
    : cards.length - 1;
  const current = cards[index];
  const tripsLabel = current ? formatIcuMessage(locale, t.cardTrips, { count: current.trips }) : '';
  const regionLabel = current
    ? formatIcuMessage(locale, t.cardRegions, { count: current.points.length })
    : '';
  const xml = useMemo(
    () =>
      current
        ? postcardSvg(current, { title: t.cardTitle, trips: tripsLabel, regions: regionLabel })
        : '',
    [current, t, tripsLabel, regionLabel]
  );
  useEffect(() => {
    if (!playing || !cards[index + 1]) return;
    const id = setTimeout(() => {
      pick(cards[index + 1].year);
      if (index + 2 >= cards.length) play(false);
    }, 2200);
    return () => clearTimeout(id);
  }, [playing, index, cards]);
  const share = async () => {
    if (!current || saving) return;
    save(true);
    fail(false);
    play(false);
    try {
      await exportPostcard(svg.current, xml, current.year, t.postcard);
    } catch {
      fail(true);
    } finally {
      save(false);
    }
  };
  const move = (i: number) => {
    play(false);
    pick(cards[i].year);
  };
  const step = (delta: -1 | 1) => {
    const disabled = saving || !cards[index + delta];
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={delta === -1 ? t.earlier : t.later}
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={delta === -1 ? 'map-card-earlier' : 'map-card-later'}
        style={{
          minWidth: sizing.touch,
          minHeight: sizing.touch,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        onPress={() => move(index + delta)}
      >
        <Icon
          name={delta === -1 ? 'chevron-left' : 'chevron-right'}
          color={disabled ? p.onDisabled : p.primary}
        />
      </Pressable>
    );
  };
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (!saving) close();
      }}
    >
      <ScreenFrame>
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: spacing.medium,
            paddingBottom: spacing.medium,
          }}
        >
          <View style={{ maxWidth: 500, width: '100%', alignSelf: 'center', gap: spacing.compact }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text
                accessibilityRole="header"
                style={[typography.section, { color: p.text, fontWeight: '700' }]}
              >
                {t.postcard}
              </Text>
              <Action
                label={common.close}
                testID="map-card-close"
                onPress={close}
                variant="ghost"
                disabled={saving}
                compact
              />
            </View>
            {!current ? (
              <Notice tone="info">{t.mapEmpty}</Notice>
            ) : (
              <>
                <Text style={[typography.label, { color: p.muted }]}>{t.localOnly}</Text>
                {cards.length > 1 && (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      {step(-1)}
                      <NavigationMenu
                        title={t.cardYear}
                        label={String(current.year)}
                        closeLabel={common.close}
                        icon="calendar"
                        testID="map-card-year"
                        disabled={saving || playing}
                        choices={cards
                          .map((card, i) => ({
                            label: String(card.year),
                            selected: index === i,
                            testID: 'map-card-year-' + card.year,
                            onPress: () => move(i),
                          }))
                          .reverse()}
                      />
                      {step(1)}
                    </View>
                    <Action
                      label={playing ? t.pause : t.play}
                      testID="map-card-play"
                      variant="secondary"
                      disabled={saving}
                      compact
                      onPress={() => {
                        if (!playing && index === cards.length - 1) pick(cards[0].year);
                        play(!playing);
                      }}
                    />
                  </View>
                )}
                <View
                  accessibilityRole="image"
                  accessible
                  accessibilityLabel={[t.cardTitle, current.year, tripsLabel, regionLabel].join(
                    ' · '
                  )}
                  style={{
                    width,
                    height: (width * 7) / 6,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radius.control,
                    overflow: 'hidden',
                    alignSelf: 'center',
                  }}
                >
                  <View
                    style={{
                      width: nativeWidth,
                      height: (nativeWidth * 7) / 6,
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      transformOrigin: 'top left',
                      transform: [{ scale: width / nativeWidth }],
                    }}
                  >
                    <SvgXml xml={xml} override={{ width: '100%', height: '100%', ref: svg }} />
                  </View>
                </View>
                {error && <Notice tone="danger">{t.imageError}</Notice>}
                <Action
                  label={Platform.OS === 'web' ? t.save : t.sheet}
                  icon="postcard"
                  onPress={share}
                  testID="map-card-share"
                  busy={saving}
                />
              </>
            )}
          </View>
        </ScrollView>
      </ScreenFrame>
    </Modal>
  );
}
