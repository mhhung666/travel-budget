import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

// Align the next read with a local minute boundary even if this screen was
// opened just before midnight. Date-only consumers keep the same value all day.
export function useLocalClock<T>(read: (now: Date) => T) {
  const [value, setValue] = useState(() => read(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const now = new Date();
      setValue(read(now));
      timer = setTimeout(update, 60_000 - (now.getTime() % 60_000));
    };
    const subscription = AppState.addEventListener('change', update);
    update();
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, [read]);
  return value;
}
