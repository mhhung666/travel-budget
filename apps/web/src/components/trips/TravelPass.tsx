'use client';

import type { ReactNode } from 'react';
import { skyline } from '@travel-budget/icons';
import { cn } from '@/lib/utils';

export function Skyline({ muted = false }: { muted?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 184 172"
      className={cn(
        'absolute bottom-0 right-0 max-w-[208px] max-h-full text-[#ace5cb]',
        muted ? 'w-[32%] opacity-35' : 'w-[46%]'
      )}
      stroke="currentColor"
      fill="none"
      strokeLinecap="round"
    >
      <path d={skyline.arcs} strokeDasharray="2 4" opacity=".33" />
      <path d={skyline.hills} fill="currentColor" stroke="none" opacity=".12" />
      <circle cx="132" cy="59" r="32" fill="#ffcf85" stroke="none" />
      <path d={skyline.clouds} opacity=".78" />
      <path d={skyline.tower} strokeWidth="1.25" strokeLinejoin="round" />
      <path d={skyline.buildings} fill="currentColor" stroke="none" opacity=".56" />
      <path d={skyline.foreground} fill="currentColor" stroke="none" opacity=".28" />
      <path d={skyline.bridge} strokeWidth="1.35" opacity=".8" />
      <path d={skyline.birds} strokeWidth="1.6" />
    </svg>
  );
}

type Props = {
  compact?: boolean;
  label: string;
  value?: string | null;
  title: string;
  children: ReactNode;
  leg?: ReactNode;
};

export function TravelPass({ compact, label, value, title, children, leg }: Props) {
  const wide = (value?.length ?? 0) > 10;
  return (
    <div className="min-w-0 overflow-hidden rounded-[20px] border bg-card shadow-sm [overflow-wrap:anywhere]">
      <div
        className={cn(
          'relative isolate flex flex-col justify-center overflow-hidden bg-[#095247] bg-gradient-to-br from-[#126555] to-[#063f3a] pl-5 text-[#fffdf8]',
          compact ? 'min-h-24 py-3' : 'min-h-40 py-5',
          wide ? 'pr-[min(15%,100px)]' : 'pr-[min(41%,190px)]'
        )}
      >
        <Skyline muted={wide} />
        <div className="relative">
          <p className="flex items-center gap-2 text-sm font-medium text-[#c1f2db]">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-[#ffd28b] ring-4 ring-[#ffdb941f]"
            />
            {label}
          </p>
          {value && (
            <p
              className={cn(
                'mt-2 font-semibold leading-tight tracking-tight tabular-nums',
                compact
                  ? 'text-xl'
                  : value.length > 5
                    ? 'text-[clamp(1.5rem,7.5vw,1.875rem)]'
                    : 'text-[clamp(1.75rem,9vw,2.875rem)]'
              )}
            >
              {value}
            </p>
          )}
          <h3 className="mt-1 text-xl font-semibold">{title}</h3>
        </div>
      </div>
      <div aria-hidden className="relative">
        {['-left-2', '-right-2'].map((side) => (
          <span
            key={side}
            className={'absolute -top-2 size-4 rounded-full bg-background ' + side}
          />
        ))}
      </div>
      {leg}
      <div
        className={cn(
          compact ? 'gap-2 p-2' : 'gap-3 p-4',
          'flex flex-wrap [&>*]:min-h-12 [&>*]:h-auto [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-28 [&>*]:whitespace-normal [&>*]:rounded-xl [&>*]:text-center'
        )}
      >
        {children}
      </div>
    </div>
  );
}
