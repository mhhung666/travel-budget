'use client';

import { regionLabel } from '@/lib/places/footprints';
import { GeoJSON } from 'react-leaflet';
import { useLocale } from 'next-intl';
import { regionPolygons } from '@travel-budget/companion/regions';

export default function CountriesLayer({
  visited,
  planned = new Set(),
  plannedLabel,
  isDark,
}: {
  visited: Set<string>;
  planned?: Set<string>;
  plannedLabel?: string;
  isDark: boolean;
}) {
  const locale = useLocale();
  const names = new Intl.DisplayNames(
    [locale === 'jp' ? 'ja' : locale === 'zh' ? 'zh-TW' : locale],
    { type: 'region', style: 'short' }
  );
  const color = isDark ? '#69d5c1' : '#10776b';
  return (
    <>
      {[...new Set([...visited, ...planned])].map((code) => {
        const coordinates = regionPolygons(code);
        if (!coordinates.length) return null;
        const future = !visited.has(code);
        const geometry = { type: 'MultiPolygon' as const, coordinates };
        return (
          <GeoJSON
            key={[code, locale, future, isDark].join('-')}
            data={geometry}
            style={{
              color,
              weight: 1.3,
              fillOpacity: future ? 0.06 : 0.3,
              dashArray: future ? '4 4' : undefined,
            }}
            onEachFeature={(_, layer) => {
              const content = document.createElement('span');
              content.textContent =
                regionLabel(code, names) + (future && plannedLabel ? ' · ' + plannedLabel : '');
              layer.bindTooltip(content, { direction: 'top', sticky: true });
            }}
          />
        );
      })}
    </>
  );
}
