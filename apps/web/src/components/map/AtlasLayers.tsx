'use client';

import { lazy, memo, Suspense, useEffect, useReducer, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { GeoJSON, Marker, Polyline, useMap } from 'react-leaflet';
import { divIcon } from 'leaflet';
import { useTranslations } from 'next-intl';
import { land } from '@travel-budget/companion/land';
import { layoutMapPins, type MapPlace, type PlacePin } from '@travel-budget/companion';

import { ATLAS_MAX_ZOOM, controlBoxes, distinctPinLabels, spreadFocusedPin } from './atlasBoxes';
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
  cluster,
  displaced,
  ...marker
}: ComponentProps<typeof Marker> & {
  pin: PlacePin;
  highlighted: boolean;
  cluster: boolean;
  displaced: boolean;
}) {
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
  const classes = [
    'atlas-dot',
    pin.place.planned ? 'is-plan' : '',
    pin.place.key.startsWith('review/') ? 'is-review' : '',
    highlighted ? 'is-selected' : '',
    cluster ? 'is-group' : '',
  ].join(' ');
  return (
    <>
      {displaced && (
        <Polyline
          interactive={false}
          positions={[[pin.place.lat, pin.place.lon], marker.position]}
          pathOptions={{ color: 'currentColor', weight: 1.5, opacity: 0.6 }}
        />
      )}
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
  reference,
  localities,
  hovered,
  onHover,
  selectedKeys,
  onSelect,
}: {
  places: MapPlace[];
  reference?: boolean;
  localities?: CanonicalPlace[];
  hovered?: string;
  onHover?: (key?: string) => void;
  selectedKeys?: string[];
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
  const selected = selectedKeys?.length === 1 ? selectedKeys[0] : undefined;
  const { x: w, y: h } = map.getSize();
  if (!w || !h) return null;
  const layout = layoutMapPins(
    places,
    (p) => map.latLngToContainerPoint([p.lat, p.lon]),
    w,
    h,
    selected ?? hovered,
    onSelect
      ? controlBoxes(w, h)
      : [
          { x: 30, y: 54, w: 56, h: 104 },
          { x: w - 61, y: h - 9, w: 122, h: 18 },
        ]
  );
  const focused =
    selected && onSelect && map.getZoom() >= ATLAS_MAX_ZOOM
      ? spreadFocusedPin(layout, selected, w, h)
      : layout;
  const pins = onSelect ? distinctPinLabels(focused) : layout;
  return (
    <>
      {(reference ?? !!onSelect) && (
        <Suspense fallback={null}>
          <ReferenceLayer pins={pins} localities={localities ?? []} />
        </Suspense>
      )}
      {pins.map((pin, index) => {
        const p = pin.place;

        const active = p.key === selected;
        const cluster = pin.members.length > 1 && !active;
        const highlighted =
          p.key === hovered || pin.members.some((m) => selectedKeys?.includes(m.key));
        const label = cluster
          ? t('nearby', { count: pin.members.length })
          : p.key.startsWith('review/')
            ? t('reviewPin', { name: p.name || t('unnamed') })
            : p.name || t(onSelect ? 'unnamed' : 'public.area');
        return (
          <PlaceMarker
            key={p.key + '|' + label}
            title={label}
            alt={label}
            displaced={index >= layout.length}
            position={
              index >= layout.length ? map.containerPointToLatLng([pin.x, pin.y]) : [p.lat, p.lon]
            }
            pin={pin}
            highlighted={highlighted}
            cluster={cluster}
            zIndexOffset={highlighted ? 1000 : 0}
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
                // The member view drives both the camera and the rail from one
                // selection, including clusters that split while flying in.
                if (onSelect) {
                  onSelect(cluster ? pin.members.map((m) => m.key) : [p.key]);
                } else if (cluster && map.getZoom() < map.getMaxZoom()) {
                  map.fitBounds(
                    pin.members.map((m) => [m.lat, m.lon] as [number, number]),
                    {
                      padding: [60, 70],
                      maxZoom: Math.min(map.getMaxZoom(), map.getZoom() + 3),
                      animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
                    }
                  );
                }
              },
            }}
          />
        );
      })}
    </>
  );
}
