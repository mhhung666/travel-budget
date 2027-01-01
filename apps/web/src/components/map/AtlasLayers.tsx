'use client';

import { lazy, memo, Suspense, useEffect, useReducer, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { GeoJSON, Marker, useMap } from 'react-leaflet';
import { divIcon } from 'leaflet';
import { useTranslations } from 'next-intl';
import { land } from '@travel-budget/companion/land';
import { layoutMapPins, type MapPlace, type PlacePin } from '@travel-budget/companion';

import { controlBoxes } from './atlasBoxes';
import type { CanonicalPlace } from '@/types/common/location';
const ReferenceLayer = lazy(() => import('./ReferenceLayer'));
const geography = { type: 'MultiPolygon' as const, coordinates: land };
const attribution = '<a href="https://www.naturalearthdata.com/">Natural Earth</a>';
export const LandLayer = memo(function LandLayer() {
  return (
    <GeoJSON
      data={geography}
      attribution={attribution}
      pane="tilePane"
      interactive={false}
      style={{ className: 'map-land', fillOpacity: 1, weight: 0.8 }}
    />
  );
});

// Retain the Leaflet icon and its event target across hover and selection.
// Replacing the dot between mousedown and mouseup can cancel a WebKit click.
function PlaceMarker({
  pin,
  highlighted,
  ...marker
}: ComponentProps<typeof Marker> & { pin: PlacePin; highlighted: boolean }) {
  const [{ host, icon }] = useState(() => {
    const host = document.createElement('span');
    const icon = divIcon({
      html: host,
      className: 'atlas-pin',
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });
    return { host, icon };
  });
  const cluster = pin.members.length > 1 && !highlighted;
  const classes = [
    'atlas-dot',
    pin.place.planned ? 'is-plan' : '',
    pin.place.key.startsWith('review/') ? 'is-review' : '',
    highlighted ? 'is-selected' : '',
    cluster ? 'is-group' : '',
  ].join(' ');
  return (
    <>
      <Marker {...marker} icon={icon} />
      {createPortal(
        <span className={classes}>
          {cluster && pin.members.length}
          {pin.side !== 'none' && (
            <span className={'atlas-label ' + pin.side} style={{ maxWidth: pin.labelWidth }}>
              {pin.place.name}
              {pin.place.tripIds.length > 1 && ' ×' + pin.place.tripIds.length}
            </span>
          )}
        </span>,
        host
      )}
    </>
  );
}

export function PlaceMarkers({
  places,
  localities,
  hovered,
  onHover,
  selected,
  onSelect,
}: {
  places: MapPlace[];
  localities?: CanonicalPlace[];
  hovered?: string;
  onHover?: (key?: string) => void;
  selected?: string;
  onSelect?: (keys: string[]) => void;
}) {
  const map = useMap();
  const t = useTranslations('map');
  const [, repaint] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const onMove = () => repaint();
    map.on('moveend resize', onMove);
    map.whenReady(onMove);
    return () => {
      map.off('moveend resize load', onMove);
    };
  }, [map]);
  const target = selected ? places.find((p) => p.key === selected) : undefined;
  const lat = target?.lat,
    lon = target?.lon;
  useEffect(() => {
    if (lat === undefined || lon === undefined) return;
    // Separate adjacent city and airport pins when focusing from the list.
    // Leave colocated points selectable through the cluster at maximum zoom.
    let zoom = Math.max(map.getZoom(), 7);
    const origin = map.project([lat, lon], 7);
    for (const point of places) {
      if (point.key === selected) continue;
      const other = map.project([point.lat, point.lon], 7);
      const gap = Math.max(Math.abs(origin.x - other.x), Math.abs(origin.y - other.y));
      if (gap < 48)
        zoom = Math.max(zoom, gap ? 7 + Math.ceil(Math.log2(48 / gap)) : map.getMaxZoom());
    }
    map.flyTo([lat, lon], Math.min(map.getMaxZoom(), zoom), {
      duration: 0.48,
      animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    });
  }, [map, lat, lon, selected, places]);
  const { x: w, y: h } = map.getSize();
  if (!w || !h) return null;
  const pins = layoutMapPins(
    places,
    (p) => map.latLngToContainerPoint([p.lat, p.lon]),
    w,
    h,
    hovered ?? selected,
    onSelect
      ? controlBoxes(w, h)
      : [
          { x: 30, y: 54, w: 56, h: 104 },
          { x: w - 61, y: h - 9, w: 122, h: 18 },
        ]
  );
  return (
    <>
      {onSelect && (
        <Suspense fallback={null}>
          <ReferenceLayer pins={pins} localities={localities ?? []} />
        </Suspense>
      )}
      {pins.map((pin) => {
        const p = pin.place;

        const active = p.key === selected;
        const label =
          pin.members.length > 1 && !active
            ? t('nearby', { count: pin.members.length })
            : p.key.startsWith('review/')
              ? t('reviewPin', { name: p.name || t('unnamed') })
              : p.name || t(onSelect ? 'unnamed' : 'public.area');
        return (
          <PlaceMarker
            key={p.key + '|' + label}
            title={label}
            alt={label}
            position={[p.lat, p.lon]}
            pin={pin}
            highlighted={active || p.key === hovered}
            zIndexOffset={active ? 1000 : 0}
            keyboard={!!onSelect || pin.members.length > 1}
            interactive={!!onSelect || pin.members.length > 1}
            eventHandlers={{
              mouseover: () => {
                if (pin.members.length === 1 && window.matchMedia?.('(any-hover: hover)').matches)
                  onHover?.(p.key);
              },
              mouseout: () => onHover?.(),
              keydown: ({ originalEvent, target }) => {
                if (originalEvent.key !== 'Enter' && originalEvent.key !== ' ') return;
                originalEvent.preventDefault();
                originalEvent.stopPropagation();
                if (!originalEvent.repeat) target.fire('click');
              },
              click: () => {
                if (!active && pin.members.length > 1 && map.getZoom() < map.getMaxZoom()) {
                  map.fitBounds(
                    pin.members.map((m) => [m.lat, m.lon] as [number, number]),
                    {
                      padding: [60, 70],
                      maxZoom: Math.min(map.getMaxZoom(), map.getZoom() + 3),
                      animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
                    }
                  );
                  return;
                }
                if (onSelect) onSelect(active ? [p.key] : pin.members.map((place) => place.key));
                else if (pin.members.length > 1) map.setView([p.lat, p.lon], map.getZoom() + 1);
              },
            }}
          />
        );
      })}
    </>
  );
}
