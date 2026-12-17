'use client';

import { useEffect, useState } from 'react';
import { localDateKey } from '@/lib/tripStatus';

function localClock() {
  const now = new Date();
  return { day: localDateKey(now), offsetMinutes: -now.getTimezoneOffset() };
}

/** Calendar day and UTC offset must describe the same instant, including on resume. */
export function useLocalDay(active = true) {
  const [clock, setClock] = useState(localClock);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const current = localClock();
      setClock((old) =>
        old.day === current.day && old.offsetMinutes === current.offsetMinutes ? old : current
      );
      const next = new Date();
      next.setHours(24, 0, 0, 0);
      timer = setTimeout(update, Math.max(100, next.getTime() - Date.now() + 50));
    };
    update();
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);
  return clock;
}
