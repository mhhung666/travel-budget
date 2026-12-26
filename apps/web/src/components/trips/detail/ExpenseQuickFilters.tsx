'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

// Room for a 44px scroll button and the focus outline on either edge.
const inset = 48;

function reveal(row: HTMLElement, chip: HTMLElement) {
  const left = chip.offsetLeft - row.scrollLeft;
  if (left < inset || left + chip.offsetWidth > row.clientWidth - inset) {
    row.scrollLeft += left + (chip.offsetWidth - row.clientWidth) / 2;
  }
}

/** Quick filters scroll on narrow screens and wrap on desktop. Keep the
 * selected chip visible when Clear appears ahead of it in the same row. */
export function ExpenseQuickFilters({ children }: { children: ReactNode }) {
  const t = useTranslations('expense');
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const clicked = useRef<HTMLButtonElement | null>(null);
  const [before, setBefore] = useState(false);
  const [after, setAfter] = useState(false);

  // Text zoom can change whether the header sticks, as well as the number
  // of visible chips. Keep the keyboard target clear of both navigation bars.
  function showFocus(target: HTMLElement) {
    if (!target.matches('button:focus-visible')) return;
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    if (viewport.current?.contains(target)) reveal(viewport.current, target);
  }

  useLayoutEffect(() => {
    const row = viewport.current!;
    const update = () => {
      setBefore(row.scrollLeft > 1);
      setAfter(row.scrollWidth - row.clientWidth - row.scrollLeft > 1);
    };
    if (clicked.current && row.contains(clicked.current)) {
      reveal(row, clicked.current);
    } else if (clicked.current && document.activeElement === document.body) {
      // Clearing the filters removes the Clear button from the tab order.
      const first = row.querySelector('button');
      first?.focus({ preventScroll: true });
      if (first) reveal(row, first);
    }
    clicked.current = null;
    const resize = () => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && row.contains(focused)) showFocus(focused);
      update();
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(row);
    for (const chip of row.children) observer?.observe(chip);
    update();
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      row.removeEventListener('scroll', update);
      window.removeEventListener('resize', resize);
    };
  }, [children]);

  const advance = (forward: boolean) => {
    const row = viewport.current!;
    const buttons = Array.from(row.querySelectorAll('button'));
    const next = forward
      ? buttons.find((b) => b.offsetLeft + b.offsetWidth > row.scrollLeft + row.clientWidth - inset)
      : buttons.reverse().find((b) => b.offsetLeft < row.scrollLeft + inset);
    if (!next) return;
    next.focus({ preventScroll: true });
    reveal(row, next);
  };

  return (
    <div
      role="group"
      aria-label={t('quickFilters')}
      className="relative min-w-0 [&_button]:scroll-mt-[calc(var(--trip-space-header-height,0px)+0.5rem)] [&_button]:scroll-mb-[calc(5rem+env(safe-area-inset-bottom))]"
      onFocus={(event) => showFocus(event.target)}
    >
      {before && (
        <button
          type="button"
          aria-controls={id}
          aria-label={t('previousFilters')}
          className="absolute inset-y-1 left-0 z-10 grid w-[44px] place-items-center rounded-full text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => advance(false)}
        >
          <ChevronLeft aria-hidden className="size-5" />
        </button>
      )}
      <div
        ref={viewport}
        id={id}
        className="relative flex min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:thin] md:flex-wrap [&>button]:h-auto [&>button]:max-w-[calc(100%-96px)] [&>button]:whitespace-normal [&>button]:[overflow-wrap:anywhere]"
        style={{
          maskImage:
            before || after
              ? `linear-gradient(to right, ${before ? 'transparent 40px, black 48px' : 'black'}, ${after ? 'black calc(100% - 48px), transparent calc(100% - 40px)' : 'black'})`
              : undefined,
        }}
        onClickCapture={(event) => {
          clicked.current = (event.target as Element).closest('button');
        }}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const chip = event.target;
          if (!(chip instanceof HTMLButtonElement)) return;
          const row = event.currentTarget;
          const next = {
            ArrowRight: chip.nextElementSibling,
            ArrowLeft: chip.previousElementSibling,
            Home: row.firstElementChild,
            End: row.lastElementChild,
          }[event.key];
          if (next instanceof HTMLButtonElement) {
            event.preventDefault();
            next.focus({ preventScroll: true });
            reveal(row, next);
          }
        }}
      >
        {children}
      </div>
      {after && (
        <button
          type="button"
          aria-controls={id}
          aria-label={t('nextFilters')}
          className="absolute inset-y-1 right-0 z-10 grid w-[44px] place-items-center rounded-full text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => advance(true)}
        >
          <ChevronRight aria-hidden className="size-5" />
        </button>
      )}
    </div>
  );
}
