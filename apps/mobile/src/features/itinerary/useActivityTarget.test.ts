import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spacing } from '@/theme/tokens';
import { useActivityTarget } from './useActivityTarget';

const h = vi.hoisted(() => ({
  focused: true,
  focus: vi.fn(),
  platform: 'ios',
  cleanup: undefined as (() => void) | undefined,
}));
vi.mock('expo-router', () => ({ useIsFocused: () => h.focused }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return h.platform;
    },
  },
  AccessibilityInfo: { sendAccessibilityEvent: h.focus },
}));
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (effect: () => (() => void) | undefined) => {
    h.cleanup = effect();
  },
}));

function mount(fetching = false) {
  function Target() {
    return useActivityTarget('day-activity', 12, fetching);
  }
  const anchor = Target();
  const list = { scrollToIndex: vi.fn(), scrollToOffset: vi.fn() };
  anchor.list.current = list as unknown as typeof anchor.list.current;
  const title = { focus: vi.fn() };
  const measureTitle = () => {
    anchor.title.current = title as unknown as typeof anchor.title.current;
    anchor.onTitleLayout();
  };
  return { anchor, list, title, measureTitle };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  h.focused = true;
  h.platform = 'ios';
  h.focus.mockClear();
});

afterEach(() => {
  h.cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('retries a virtualized activity below a tall header, then focuses its measured title once', () => {
  const { anchor, list, title, measureTitle } = mount();
  anchor.measureHeader(700);
  list.scrollToIndex.mockImplementationOnce(() =>
    anchor.onScrollToIndexFailed({ index: 12, averageItemLength: 230 })
  );
  vi.advanceTimersByTime(20);
  expect(list.scrollToOffset).toHaveBeenCalledWith({
    offset: spacing.medium + 700 + 12 * 230,
    animated: false,
  });
  expect(h.focus).not.toHaveBeenCalled();
  measureTitle();
  vi.runAllTimers();
  expect(list.scrollToIndex).toHaveBeenLastCalledWith({
    index: 12,
    viewOffset: spacing.small,
    animated: false,
  });
  expect(h.focus).toHaveBeenCalledWith(title, 'focus');
  measureTitle();
  vi.runAllTimers();
  expect(h.focus).toHaveBeenCalledTimes(1);
  expect(list.scrollToIndex).toHaveBeenCalledTimes(2);
});

it('ignores early layout during refresh or on a background screen', () => {
  const refreshing = mount(true);
  refreshing.measureTitle();
  h.focused = false;
  const background = mount();
  background.measureTitle();
  vi.runAllTimers();
  expect(refreshing.list.scrollToIndex).not.toHaveBeenCalled();
  expect(background.list.scrollToIndex).not.toHaveBeenCalled();
  expect(h.focus).not.toHaveBeenCalled();
});

it.each(['drag', 'unmount'])('does not steal focus or scroll again after %s', (action) => {
  const { anchor, list, measureTitle } = mount();
  vi.advanceTimersByTime(20);
  if (action === 'drag') anchor.onDrag();
  else h.cleanup?.();
  measureTitle();
  vi.runAllTimers();
  expect(list.scrollToIndex).toHaveBeenCalledTimes(1);
  expect(h.focus).not.toHaveBeenCalled();
});

it('uses DOM focus for the Expo web target', () => {
  h.platform = 'web';
  const { title, measureTitle } = mount();
  measureTitle();
  vi.runAllTimers();
  expect(title.focus).toHaveBeenCalledTimes(1);
  expect(h.focus).not.toHaveBeenCalled();
});
