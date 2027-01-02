'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

function navigatePeriods(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const button = event.target;
  if (!(button instanceof HTMLButtonElement)) return;
  const row = event.currentTarget;
  const next = {
    ArrowLeft: button.previousElementSibling,
    ArrowRight: button.nextElementSibling,
    Home: row.firstElementChild,
    End: row.lastElementChild,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  if (next instanceof HTMLButtonElement) {
    next.focus({ preventScroll: true });
    next.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
}

interface HistogramPeriodsProps {
  axisKey: string;
  count: number;
  interactive: boolean;
  t: (key: string) => string;
  children: ReactNode;
}

// The labels can overflow even when every bar fits. Keep scroll state here so
// paging does not redraw the plot or reformat a year's worth of amounts.
export function HistogramPeriods({
  axisKey,
  count,
  interactive,
  t,
  children,
}: HistogramPeriodsProps) {
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState(false);
  const [after, setAfter] = useState(false);
  const overflow = before || after;
  const keyboard = interactive && count > 1;
  const description = [overflow && id + '-scroll', keyboard && id + '-keys']
    .filter(Boolean)
    .join(' ');

  useLayoutEffect(() => {
    viewport.current!.scrollLeft = 0;
  }, [axisKey, count]);

  useLayoutEffect(() => {
    const row = viewport.current!;
    const update = () => {
      // A touch bounce can move scrollLeft outside the actual scroll range.
      const max = row.scrollWidth - row.clientWidth;
      const canScroll = row.clientWidth > 0 && max > 1;
      setBefore(canScroll && row.scrollLeft > 1);
      setAfter(canScroll && max - row.scrollLeft > 1);
    };

    const measure = () => {
      // Fit a whole number of periods, including the gaps between them.
      // At large font sizes a single cell can use the entire viewport.
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      // The labels use rem. WebKit can still report the row's inherited
      // font size from before a text-size change during layout.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // Measure the formatted values before writing any styles. The widest
      // amount plus two edges and at most 1rem of padding sets the page size.
      let minWidth = 5.5 * rem;
      for (const value of row.querySelectorAll<HTMLElement>('[data-period-value]')) {
        minWidth = Math.max(minWidth, value.scrollWidth + rem + 3);
      }
      const slots = Math.max(1, Math.floor((row.clientWidth + gap) / (minWidth + gap)));
      row.style.gridAutoColumns = `calc((100% + ${gap}px) / ${slots} - ${gap}px)`;
      update();
    };

    measure();
    // A new column width can change wrapping and therefore the observed height.
    let frame: number | undefined;
    const schedule = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        measure();
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(row);
    if (!observer) window.addEventListener('resize', measure);
    row.addEventListener('scroll', update, { passive: true });
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      row.removeEventListener('scroll', update);
    };
  }, [children]);

  function page(direction: number) {
    const row = viewport.current!;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    row.scrollLeft += direction * (row.clientWidth + gap);
  }

  return (
    <div className="mt-2 min-w-0">
      {overflow && (
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 text-sm text-muted-foreground">
          <p id={id + '-scroll'} className="text-balance">
            {t('chartDateScrollHint')}
          </p>
          {/* Pointer shortcuts duplicate the keyboard navigation within the single Tab stop. */}
          <div className="ml-auto flex gap-1">
            {([-1, 1] as const).map((direction) => {
              const Icon = direction < 0 ? ChevronLeft : ChevronRight;
              const label = t(direction < 0 ? 'chartEarlierPeriods' : 'chartLaterPeriods');
              return (
                <button
                  key={direction}
                  type="button"
                  tabIndex={-1}
                  aria-label={label}
                  title={label}
                  aria-controls={id}
                  disabled={direction < 0 ? !before : !after}
                  className="grid size-[44px] place-items-center rounded-full text-foreground enabled:hover:bg-muted disabled:text-muted-foreground disabled:opacity-50"
                  onClick={() => page(direction)}
                >
                  <Icon className="size-5" aria-hidden />
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div
        id={id}
        ref={viewport}
        className="peer grid touch-pan-x snap-x snap-mandatory grid-flow-col gap-2 overflow-x-auto overscroll-x-contain pb-1"
        role={interactive ? 'toolbar' : 'region'}
        aria-label={t('chartData')}
        aria-describedby={description || undefined}
        tabIndex={interactive ? -1 : 0}
        onKeyDown={interactive ? navigatePeriods : undefined}
      >
        {children}
      </div>
      {keyboard && (
        <p
          id={id + '-keys'}
          className="hidden text-sm text-muted-foreground peer-has-[:focus-visible]:block"
        >
          {t('chartKeyboardHint')}
        </p>
      )}
    </div>
  );
}
