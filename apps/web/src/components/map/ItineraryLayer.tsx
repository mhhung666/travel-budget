'use client';
import { Fragment, lazy, Suspense, useEffect, useReducer } from 'react';
import { divIcon } from 'leaflet';
import { Marker, Polyline, useMap } from 'react-leaflet';
import { useLocale, useTranslations } from 'next-intl';
import type { RoutePoint, RouteStay } from '@/lib/places/routeTypes';
import { controlBoxes, overlap } from './atlasBoxes';
import { routePointName, routeTimingLabel, serviceName } from './routeDisplay';
import { arrowLayout, position, type DrawnLeg } from './routeGeometry';

const ReferenceLayer = lazy(() => import('./ReferenceLayer'));

function directionIcon(
  angle: number,
  day: string,
  width: number,
  flight: boolean,
  active: boolean
) {
  const html = document.createElement('span');
  const arrow = document.createElement('i');
  arrow.style.transform = 'rotate(' + angle + 'deg)';
  html.append(arrow);
  if (width > 26) html.append(day);
  html.setAttribute('aria-hidden', 'true');
  return divIcon({
    className: 'atlas-direction ' + (flight ? 'by-air' : 'by-ground') + (active ? ' active' : ''),
    html,
    iconSize: [width, 30],
    iconAnchor: [width / 2, 15],
  });
}

export default function ItineraryLayer({
  startDate,
  segments,
  stays,
  selected,
  onSelect,
  planned,
}: {
  startDate?: string;
  segments: DrawnLeg[];
  stays: RouteStay[];
  selected?: string;
  onSelect: (key: string) => void;
  planned: boolean;
}) {
  const map = useMap();
  const t = useTranslations('map'),
    locale = useLocale();
  const [, repaint] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const update = () => repaint();
    map.on('moveend resize', update);
    map.whenReady(update);
    return () => {
      map.off('moveend resize load', update);
    };
  }, [map]);
  const { x: w, y: h } = map.getSize();
  if (!w || !h) return null;
  const ordered = [...segments].sort(
    (a, b) => Number(b.leg.id === selected) - Number(a.leg.id === selected)
  );
  const nodes = new Map<string, { point: RoutePoint; stay: boolean; endpoint: boolean }>();
  for (const { leg } of ordered)
    for (const point of [leg.from, leg.to])
      nodes.set(point.id, { point, stay: false, endpoint: true });
  for (const { point } of stays) {
    const existing = nodes.get(point.id);
    if (existing) existing.stay = true;
    else nodes.set(point.id, { point, stay: true, endpoint: false });
  }
  const center = map.project(map.getCenter());
  const project = (p: [number, number]) => {
    const pt = map.project(p);
    return { x: pt.x - center.x + w / 2, y: pt.y - center.y + h / 2 };
  };
  const taken = controlBoxes(w, h);
  for (const { point } of nodes.values()) taken.push({ ...project(position(point)), w: 14, h: 14 });
  const directions = ordered.map(({ leg, paths }) => {
    const arrow = arrowLayout(paths, project, taken, w, h);
    if (!arrow) return null;
    const title = [
      routeTimingLabel(leg, startDate, t),
      serviceName(leg),
      routePointName(leg.from, locale) + ' → ' + routePointName(leg.to, locale),
    ]
      .filter(Boolean)
      .join(' · ');
    const { x, y, angle, origin } = arrow;
    const pos = map.containerPointToLatLng([x, y]);
    const active = leg.id === selected;
    return (
      <Fragment key={leg.id + title}>
        {(origin.x !== x || origin.y !== y) && (
          <Polyline
            positions={[map.containerPointToLatLng([origin.x, origin.y]), pos]}
            interactive={false}
            pathOptions={{ weight: 1, opacity: 0.65, color: 'currentColor' }}
          />
        )}
        <Marker
          position={pos}
          icon={directionIcon(
            angle,
            t('routeDay', { day: leg.day }),
            arrow.w,
            leg.mode === 'flight',
            active
          )}
          title={title}
          alt={title}
          zIndexOffset={active ? 1800 : 1200}
          eventHandlers={{
            click: () => onSelect(leg.id),
            keydown: ({ originalEvent }) => {
              if (originalEvent.key === 'Enter' || originalEvent.key === ' ') {
                originalEvent.preventDefault();
                originalEvent.stopPropagation();
                if (!originalEvent.repeat) onSelect(leg.id);
              }
            },
          }}
        />
      </Fragment>
    );
  });
  const labels = new Set<string>();
  const markers = [...nodes.values()].map(({ point, stay, endpoint }) => {
    const p = project(position(point));
    const name = routePointName(point, locale);
    const text = point.id.startsWith('iata:') ? point.id.slice(5) : name;
    const html = document.createElement('span');
    const width = Math.min(
      128,
      Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 12 : 7), 14)
    );
    for (const [dx, dy] of [
      [0, -20],
      [0, 20],
      [width / 2 + 13, 0],
      [-width / 2 - 13, 0],
    ]) {
      const box = { x: p.x + dx, y: p.y + dy, w: width, h: 20 };
      if (
        box.x < width / 2 + 3 ||
        box.y < 12 ||
        box.x > w - width / 2 - 3 ||
        box.y > h - 12 ||
        taken.some((b) => overlap(b, box))
      )
        continue;
      const label = document.createElement('span');
      label.textContent = text;
      label.style.width = width + 'px';
      label.style.transform = 'translate(calc(-50% + ' + dx + 'px),calc(-50% + ' + dy + 'px))';
      html.append(label);
      taken.push(box);
      labels.add(text);
      break;
    }
    const icon = divIcon({
      className: 'atlas-route-node' + (stay ? ' is-stay' : '') + (endpoint ? ' is-endpoint' : ''),
      html,
      iconSize: [12, 12],
    });
    return (
      <Marker
        key={point.id}
        position={position(point)}
        icon={icon}
        title={name}
        alt={name}
        keyboard={false}
        interactive={false}
        zIndexOffset={300}
      />
    );
  });
  return (
    <>
      <Suspense fallback={null}>
        <ReferenceLayer pins={[]} localities={[]} reserved={taken} routeLabels={labels} />
      </Suspense>
      {segments.map(({ leg, transfer }) =>
        transfer ? (
          <Polyline
            key={'transfer-' + leg.id}
            className="atlas-transfer"
            positions={transfer}
            interactive={false}
            pathOptions={{
              color: 'hsl(var(--foreground))',
              weight: 2.5,
              dashArray: '1 5',
              opacity: selected && selected !== leg.id ? 0.4 : 0.85,
            }}
          />
        ) : null
      )}
      {ordered.toReversed().map(({ leg, paths }) => {
        const active = leg.id === selected;
        const flight = leg.mode === 'flight';
        const click = () => onSelect(leg.id);
        return (
          <Fragment key={leg.id + leg.mode + String(active)}>
            <Polyline
              positions={paths}
              eventHandlers={{ click }}
              pathOptions={{ weight: 16, opacity: 0 }}
            />
            <Polyline
              positions={paths}
              className={
                'atlas-day-route ' + (flight ? 'by-air' : 'by-ground') + (active ? ' active' : '')
              }
              eventHandlers={{ click }}
              pathOptions={{
                weight: active ? 5 : 3,
                opacity: selected && !active ? 0.48 : 0.95,
                dashArray: planned ? '7 5' : undefined,
              }}
              smoothFactor={0.25}
            />
          </Fragment>
        );
      })}
      {markers}
      {directions}
    </>
  );
}
