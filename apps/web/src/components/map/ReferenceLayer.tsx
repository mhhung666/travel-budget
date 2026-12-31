'use client';

import { memo, useMemo, useEffect } from 'react';
import { divIcon } from 'leaflet';
import { Marker, Polyline, ScaleControl, useMap } from 'react-leaflet';
import { useLocale, useTranslations } from 'next-intl';
import type { PlacePin } from '@travel-budget/companion';
import { regionBounds, regions, decodeRing, type Region } from '@/lib/places/regions';
import type { CanonicalPlace } from '@/types/common/location';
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

export default function ReferenceLayer({
  pins,
  localities,
}: {
  pins: PlacePin[];
  localities: CanonicalPlace[];
}) {
  const map = useMap(),
    locale = useLocale(),
    t = useTranslations('map');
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
    bounds = map.getBounds(),
    center = map.getCenter();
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
    project: (p) => map.latLngToContainerPoint([p.lat, p.lon]),
  });
  const here = zoom >= 4 ? centerRegion(center.lat, center.lng, names, locale) : '';
  const caption =
    here ||
    (zoom < 4 ? t('mapWorld') : center.lat.toFixed(2) + '°, ' + center.lng.toFixed(2) + '°');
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
      <div className="atlas-breadcrumb" role="status" aria-label={t('mapCenter')}>
        {caption}
      </div>
    </>
  );
}
