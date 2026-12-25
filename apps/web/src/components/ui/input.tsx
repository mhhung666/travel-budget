import * as React from 'react';
import { CalendarDays, Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';

const nativeHints = {
  date: 'pickDate',
  time: 'pickTime',
  'datetime-local': 'pickDateTime',
  month: 'pickMonth',
} as const;

function hasNativeHint(type?: string): type is keyof typeof nativeHints {
  return !!type && Object.hasOwn(nativeHints, type);
}

function NativeHint({ type }: { type: keyof typeof nativeHints }) {
  const t = useTranslations('common');
  const Icon = type === 'time' ? Clock : CalendarDays;
  // Native controls ignore placeholder. Leave focus, keyboard entry and picker
  // activation on the actual input, including when the field is empty on iOS.
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-px flex items-center justify-between gap-1 rounded-[inherit] bg-background px-2 text-sm text-muted-foreground peer-focus:hidden"
    >
      {t(nativeHints[type])}
      <Icon aria-hidden className="size-4 shrink-0" />
    </span>
  );
}

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(
  ({ className, type, ...props }, ref) => {
    const nativeType = hasNativeHint(type) ? type : null;
    const input = (
      <input
        type={type}
        // Flex layout can push the browser's built-in picker past the editing segments.
        className={cn(
          'flex h-9 min-h-11 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm ring-offset-background transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
          nativeType &&
            'peer block box-border min-w-0 max-w-full border-muted-foreground/75 px-[min(0.5rem,8px)] text-foreground',
          className
        )}
        ref={ref}
        {...props}
      />
    );
    if (!nativeType) return input;
    return (
      <span className="relative grid w-full min-w-0 max-w-full grid-cols-1 rounded-md">
        {input}
        {props.value === '' && <NativeHint type={nativeType} />}
      </span>
    );
  }
);
Input.displayName = 'Input';

export { Input };
