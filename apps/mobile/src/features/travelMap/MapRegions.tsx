import { Path } from 'react-native-svg';
import { atlasPath, type MapFrame } from '@travel-budget/companion';
import { regionPolygons } from '@travel-budget/companion/regions';
import { usePalette } from '@/theme/usePalette';

export default function MapRegions({
  frame,
  past,
  planned,
}: {
  frame: MapFrame;
  past: Set<string>;
  planned: Set<string>;
}) {
  const p = usePalette();
  return (
    <>
      {[...past, ...planned].map((code) => {
        const d = atlasPath(regionPolygons(code), frame);
        const future = planned.has(code);
        return d ? (
          <Path
            key={code}
            d={d}
            fillRule="evenodd"
            fill={p.mapDot}
            fillOpacity={future ? 0.08 : 0.26}
            stroke={p.mapDot}
            strokeWidth={1.25}
            strokeDasharray={future ? [5, 4] : undefined}
          />
        ) : null;
      })}
    </>
  );
}
