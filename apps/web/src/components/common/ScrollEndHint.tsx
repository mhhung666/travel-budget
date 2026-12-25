'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

// Place last in the actual scroll container. The sentinel follows expanding
// sections, text zoom and viewport changes without measuring on every scroll.
export function ScrollEndHint() {
  const end = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const target = end.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setMore(!entry.isIntersecting), {
      root: target.parentElement,
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div aria-hidden ref={end} className="h-px shrink-0" />
      {more && (
        <div aria-hidden className="pointer-events-none sticky bottom-0 z-10 h-0 shrink-0">
          <div className="absolute inset-x-0 bottom-0 flex h-8 items-end justify-center bg-gradient-to-t from-background via-background/80 to-transparent">
            <ChevronDown className="size-4 text-muted-foreground" />
          </div>
        </div>
      )}
    </>
  );
}
