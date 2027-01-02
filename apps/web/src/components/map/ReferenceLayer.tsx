'use client';

import { memo, useMemo, useEffect, useCallback, useSyncExternalStore } from 'react';
import { divIcon } from 'leaflet';
import { Marker, Polyline, ScaleControl, useMap } from 'react-leaflet';
import { useLocale, useTranslations } from 'next-intl';
import type { PlacePin } from '@travel-budget/companion';
import { regionBounds, regions, decodeRing, type Region } from '@/lib/places/regions';
import type { CanonicalPlace } from '@/types/common/location';
import type { AtlasBox } from './atlasBoxes';
import { centerRegion, referenceLabels, type AtlasLabel } from './referenceLabels';

const source =
  '<a href="https://data.gov.tw/dataset/7442" title="直轄市、縣市界線（2025）">內政部國土測繪中心</a> · <a href="https://data.gov.tw/license">OGDL</a>';
const Border = memo(function Border({ region }: { region: Region }) {
  const coordinates = useMemo(
    () =>
      region.polygons.flatMap((p) =>
        p.map((ring) => {
          const path = decodeRing(ring);
          return [...path, path[0]];
        })
      ),
    [region]
  );
  return (
    <Polyline
      positions={coordinates}
      interactive={false}
      className="atlas-admin-line"
      pathOptions={{ weight: 1.15, opacity: 0.9 }}
    />
  );
});

function nameIcon(item: AtlasLabel) {
  const text = document.createElement('span');
  text.textContent = item.name;
  text.setAttribute('aria-hidden', 'true');
  return divIcon({
    className: 'atlas-reference atlas-' + item.level,
    html: text,
    iconSize: [item.w, item.h],
    iconAnchor: [item.w / 2 - item.dx, item.h / 2 - item.dy],
  });
}

// Moving the map only updates this short caption. Rebuilding every border,
// marker and collision box can wait for moveend.
function MapCenter({ names, visible }: { names: Intl.DisplayNames; visible: Set<string> }) {
  const map = useMap();
  const locale = useLocale();
  const t = useTranslations('map');
  const subscribe = useCallback(
    (notify: () => void) => {
      map.on('move', notify);
      return () => {
        map.off('move', notify);
      };
    },
    [map]
  );
  const caption = useSyncExternalStore(subscribe, () => {
    if (map.getZoom() < 4) return t('mapWorld');
    const center = map.getCenter();
    return centerRegion(center.lat, center.lng, names, locale);
  });
  if (!caption) return null;
  return (
    <div
      className={visible.has(caption) ? 'sr-only' : 'atlas-breadcrumb'}
      lang={locale === 'zh' ? 'zh-Hant-TW' : locale === 'jp' ? 'ja' : locale}
      translate="no"
      role="status"
      aria-label={t('mapCenter')}
    >
      {caption}
    </div>
  );
}

export default function ReferenceLayer({
  pins,
  localities,
  reserved,
  routeLabels,
}: {
  pins: PlacePin[];
  localities: CanonicalPlace[];
  reserved?: AtlasBox[];
  routeLabels?: Set<string>;
}) {
  const map = useMap(),
    locale = useLocale();
  const names = useMemo(
    () =>
      new Intl.DisplayNames([locale === 'jp' ? 'ja' : locale === 'zh' ? 'zh-TW' : locale], {
        type: 'region',
        style: 'short',
      }),
    [locale]
  );
  useEffect(() => {
    const control = map.attributionControl;
    control?.addAttribution(source);
    return () => {
      control?.removeAttribution(source);
    };
  }, [map]);
  const zoom = map.getZoom(),
    { x: width, y: height } = map.getSize(),
    bounds = map.getBounds();
  const borders =
    zoom < 4.5
      ? []
      : regions.filter((region) => {
          const { west, east, north, south } = regionBounds(region);
          return bounds.intersects([
            [south, west],
            [north, east],
          ]);
        });
  const labels = referenceLabels({
    zoom,
    width,
    height,
    locale,
    names,
    pins,
    localities,
    reserved,
    routeLabels,
    project: (p) => map.latLngToContainerPoint([p.lat, p.lon]),
  });
  const visible = new Set([...labels.map((item) => item.name), ...(routeLabels ?? [])]);
  for (const pin of pins) if (pin.side !== 'none') visible.add(pin.place.name);
  return (
    <>
      <ScaleControl position="bottomleft" maxWidth={90} imperial={false} />

      {borders.map((r) => (
        <Border key={r.code} region={r} />
      ))}
      {labels.map((item) => (
        <Marker
          alt=""
          key={item.id}
          position={[item.lat, item.lon]}
          icon={nameIcon(item)}
          opacity={1}
          interactive={false}
          keyboard={false}
          zIndexOffset={-1800}
        />
      ))}
      <MapCenter names={names} visible={visible} />
    </>
  );
}
