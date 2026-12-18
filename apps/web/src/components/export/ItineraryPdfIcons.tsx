import { Path, Svg } from '@react-pdf/renderer';
import type { ActivityType } from '@/types';

// Single-stroke route symbols stay crisp on paper and require no icon fonts or image downloads.
const train =
  'M5 15V6Q5 3 12 3Q19 3 19 6V15Q19 18 16 18H8Q5 18 5 15ZM5 11H19M12 4V11M8 14H9M15 14H16M9 18L6 21M15 18L18 21';
const paths: Record<ActivityType, string> = {
  flight:
    'M3 14L9 10L9 4L11 3L14 8L19 5Q22 4 21 7L16 12L19 18L17 20L12 15L7 18L6 21L4 20L4 17L2 15Z',
  ground_transport: train,
  transport: train,
  sightseeing:
    'M20 10Q20 15 12 22Q4 15 4 10A8 8 0 1 1 20 10ZM15 10A3 3 0 1 1 9 10A3 3 0 1 1 15 10Z',
  accommodation: 'M3 5V20M21 20V13Q21 10 18 10H12V15M3 15H21M9 10A2 2 0 1 1 5 10A2 2 0 1 1 9 10Z',
  food: 'M4 3V9Q4 12 7 12Q10 12 10 9V3M7 3V21M18 21V3Q14 6 14 12H18',
  shopping: 'M5 8H19L20 21H4ZM9 10V6A3 3 0 0 1 15 6V10',
  activity: 'M3 5H21V10A2 2 0 0 0 21 14V19H3V14A2 2 0 0 0 3 10ZM15 5V8M15 11V13M15 16V19',
  other: 'M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM8 16L10 10L16 8L14 14Z',
};

export function RouteSymbol({ kind }: { kind: ActivityType }) {
  return (
    <Svg viewBox="0 0 24 24" width={14} height={14}>
      <Path
        d={paths[kind] ?? paths.other}
        fill="none"
        stroke="#116c67"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
