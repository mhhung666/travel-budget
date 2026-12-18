import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineBanner } from '@/components/OfflineBanner';

const inset = () => document.documentElement.style.getPropertyValue('--offline-inset');
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reserves the actual wrapped height and releases space on reconnect or unmount', () => {
  let online = true;
  let height = 28;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height);
  vi.stubGlobal('innerHeight', 800);
  let measure: () => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
  );

  const { unmount } = render(<OfflineBanner />);
  expect(screen.queryByRole('status')).toBeNull();
  online = false;
  fireEvent(window, new Event('offline'));
  const banner = screen.getByRole('status');
  expect(banner.style.position).toEqual('sticky');
  expect(inset()).toBe('28px');
  height = 78;
  measure();
  expect(inset()).toBe('78px');

  vi.stubGlobal('innerHeight', 320);
  fireEvent(window, new Event('resize'));
  expect(banner.style.position).toBe('static');
  expect(inset()).toBe('0px');
  height = 28;
  measure();
  expect(inset()).toBe('28px');

  online = true;
  fireEvent(window, new Event('online'));
  expect(inset()).toBe('');
  expect(disconnect).toHaveBeenCalledTimes(1);
  online = false;
  fireEvent(window, new Event('offline'));
  unmount();
  expect(inset()).toBe('');
  expect(disconnect).toHaveBeenCalledTimes(2);
});

it('leaves the banner in normal document flow without size observation', () => {
  vi.stubGlobal('ResizeObserver', undefined);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  render(<OfflineBanner />);
  expect(screen.getByRole('status').style.position).toBe('');
  expect(inset()).toBe('');
});
