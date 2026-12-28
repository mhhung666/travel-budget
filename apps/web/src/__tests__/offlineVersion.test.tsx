import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineVersion } from '@/components/pwa/OfflineVersion';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `v${values.version} · ${values.build}` : key,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function worker(state = 'activated') {
  return Object.assign(new EventTarget(), { state, postMessage: vi.fn() });
}

function browser() {
  const active = worker();
  const workers = Object.assign(new EventTarget(), { controller: active });
  vi.stubGlobal('navigator', { serviceWorker: workers });
  const channels: Channel[] = [];
  class Channel {
    port1 = { onmessage: null as null | ((event: { data: unknown }) => void), close: vi.fn() };
    port2 = { close: vi.fn() };
    constructor() {
      channels.push(this);
    }
    reply(data: unknown) {
      act(() => this.port1.onmessage?.({ data }));
    }
  }
  vi.stubGlobal('MessageChannel', Channel);
  return { workers, active, channels };
}

it('compares both version and build when another tab activates a worker', () => {
  vi.stubEnv('APP_VERSION', '1.2.3');
  vi.stubEnv('APP_BUILD_ID', 'def-5678');
  const { workers, active, channels } = browser();
  const view = render(<OfflineVersion />);
  expect(active.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'GET_OFFLINE_BUILD' }, [
    channels[0].port2,
  ]);
  channels[0].reply({ version: '1.2.3', build: 'ABC_1234' });
  expect(screen.getByText('v1.2.3 · ABC_1234')).toBeVisible();
  expect(screen.getByText('buildMismatch')).toBeVisible();
  expect(channels[0].port1.close).toHaveBeenCalledOnce();

  const next = worker('activating');
  workers.controller = next;
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  expect(view.container).toBeEmptyDOMElement();
  expect(next.postMessage).not.toHaveBeenCalled();
  next.state = 'activated';
  act(() => next.dispatchEvent(new Event('statechange')));
  channels[1].reply({ version: '1.2.3', build: 'def-5678' });
  expect(screen.getByText('v1.2.3 · def-5678')).toBeVisible();
  expect(screen.getByText('buildMatch')).toBeVisible();
  expect(screen.queryByText('buildMismatch')).toBeNull();
  view.unmount();
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  expect(next.postMessage).toHaveBeenCalledOnce();
});

it('never calls different versions a match, even with the same short identifier', () => {
  vi.stubEnv('APP_VERSION', '1.2.4');
  vi.stubEnv('APP_BUILD_ID', 'ABC_1234');
  const { channels } = browser();
  render(<OfflineVersion />);
  channels[0].reply({ version: '1.2.3', build: 'ABC_1234' });
  expect(screen.getByText('buildMismatch')).toBeVisible();
  expect(screen.queryByText('buildMatch')).toBeNull();
});

it('makes no comparison if the page has no release build identifier', () => {
  vi.stubEnv('APP_VERSION', '1.2.3');
  vi.stubEnv('APP_BUILD_ID', undefined);
  const { channels } = browser();
  render(<OfflineVersion />);
  channels[0].reply({ version: '1.2.3', build: 'ABC_1234' });
  expect(screen.getByText('v1.2.3 · ABC_1234')).toBeVisible();
  expect(screen.queryByText(/buildMatch|buildMismatch/)).toBeNull();
});

it('drops late replies, invalid metadata and silent legacy workers', () => {
  vi.useFakeTimers();
  const { workers, channels } = browser();
  const { container } = render(<OfflineVersion />);
  workers.controller = worker();
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  expect(channels[0].port1.onmessage).toBeNull();
  channels[1].reply({ version: '1.2.3', build: 'invalid/identifier' });
  expect(container).toBeEmptyDOMElement();
  workers.controller = worker();
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  act(() => vi.advanceTimersByTime(3000));
  expect(channels[2].port1.close).toHaveBeenCalledOnce();
  expect(channels[2].port1.onmessage).toBeNull();
  expect(container).toBeEmptyDOMElement();
});

it('checks the controller again on back-forward cache restore only', () => {
  const { workers, channels } = browser();
  const { container } = render(<OfflineVersion />);
  channels[0].reply({ version: '1.2.3', build: 'previous' });
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow')));
  expect(channels).toHaveLength(1);
  workers.controller = worker();
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(container).toBeEmptyDOMElement();
  channels[1].reply({ version: '1.2.4', build: 'NEWBUILD' });
  expect(screen.getByText('v1.2.4 · NEWBUILD')).toBeVisible();
});

it('leaves the footer alone when the browser denies service worker access', () => {
  vi.stubGlobal('navigator', {
    get serviceWorker() {
      throw new Error('Storage unavailable');
    },
  });
  expect(render(<OfflineVersion />).container).toBeEmptyDOMElement();
});

it('does not replace the page version with a guess when messaging is unavailable', () => {
  const { active, channels } = browser();
  active.postMessage.mockImplementation(() => {
    throw new Error('Worker stopped');
  });
  const { container } = render(<OfflineVersion />);
  expect(channels[0].port1.close).toHaveBeenCalledOnce();
  expect(channels[0].port2.close).toHaveBeenCalledOnce();
  expect(container).toBeEmptyDOMElement();
});
