import { useLayoutEffect, useRef } from 'react';
import { AccessibilityInfo, Platform, type FlatList } from 'react-native';
import { useIsFocused } from 'expo-router';
import type { ItineraryActivity } from '@travel-budget/contracts';
import type { TextHandle } from '@/components/Text';
import { spacing } from '@/theme/tokens';

// An activity may be below a long header or outside FlatList's render window.
// The initial content-size event can precede both cell layout and the end of refresh.
export function useActivityTarget(key: string | undefined, index: number, fetching: boolean) {
  const focused = useIsFocused();
  const list = useRef<FlatList<ItineraryActivity>>(null);
  const title = useRef<TextHandle>(null);
  const headerHeight = useRef(0);
  const positioned = useRef<string | undefined>(undefined);
  const missedIndex = useRef(false);
  const retry = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!focused || !key) {
      positioned.current = undefined;
      return;
    }
    if (fetching || index < 0 || key === positioned.current) return;
    let frame: number;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const position = () => {
      if (!list.current || positioned.current === key) return;
      missedIndex.current = false;
      list.current.scrollToIndex({ index, viewOffset: spacing.small, animated: false });
      if (!title.current || missedIndex.current) {
        // A distant target is virtualized. The estimated offset brings its cells
        // into the render window; wait for their actual, variable heights.
        if (++attempts < 8) timer = setTimeout(position, 80);
        return;
      }
      frame = requestAnimationFrame(() => {
        if (!title.current || positioned.current === key) return;
        positioned.current = key;
        if (Platform.OS === 'web') title.current.focus();
        else AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
      });
    };
    retry.current = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    frame = requestAnimationFrame(position);
    return () => {
      retry.current = null;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [key, index, fetching, focused]);
  return {
    list,
    title,
    measureHeader: (height: number) => {
      headerHeight.current = height;
    },
    onTitleLayout: () => retry.current?.(),
    onDrag: () => {
      positioned.current = key;
    },
    onScrollToIndexFailed: ({
      index: missed,
      averageItemLength,
    }: {
      index: number;
      averageItemLength: number;
    }) => {
      if (!key || index !== missed || positioned.current === key) return;
      missedIndex.current = true;
      list.current?.scrollToOffset({
        offset: spacing.medium + headerHeight.current + index * averageItemLength,
        animated: false,
      });
    },
  };
}
