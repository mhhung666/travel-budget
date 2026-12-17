import { categoryGlyph, glyphs, type TravelGlyph } from '@travel-budget/icons';
import { cn } from '@/lib/utils';

export function TravelIcon({
  name,
  size = 22,
  accent = 'gold',
  className,
}: {
  name: TravelGlyph;
  size?: number;
  accent?: 'gold' | 'active' | 'none';
  className?: string;
}) {
  const icon = glyphs[name];
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={cn('shrink-0', className)}
      fill="none"
      data-travel-icon={name}
    >
      <g transform={name === 'tickets' ? 'rotate(-12 16 16)' : undefined}>
        {accent !== 'none' && (
          <path
            d={icon.tint}
            fillRule="evenodd"
            fill={accent === 'gold' ? 'var(--travel-gold)' : 'currentColor'}
            opacity={accent === 'gold' ? 0.45 : 0.25}
          />
        )}
        <path
          d={icon.line}
          stroke="currentColor"
          strokeWidth={size >= 28 ? 1.9 : 2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
export function CategoryIcon({
  code,
  ...props
}: Omit<Parameters<typeof TravelIcon>[0], 'name'> & { code: string }) {
  return <TravelIcon name={categoryGlyph(code)} {...props} />;
}
