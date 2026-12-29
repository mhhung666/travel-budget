import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineVersion } from '@/components/pwa/OfflineVersion';
import { stubBuildChannels } from '@/test/offlineBuild';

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
  return { workers, active, channels: stubBuildChannels() };
}

it('compares both version and build when another tab activates a worker', () => {
  vi.stubEnv('APP_VERSION', '1.2.3');
  vi.stubEnv('APP_BUILD_ID', 'def-5678');
  const { workers, active, channels } = browser();
  const view = render(<OfflineVersion />);
  expect(screen.getByText('offlineVersionChecking')).toBeVisible();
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
  expect(screen.getByText('offlineVersionChecking')).toBeVisible();
  expect(screen.queryByText(/ABC_1234|buildMismatch/)).toBeNull();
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
  render(<OfflineVersion />);
  workers.controller = worker();
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  expect(channels[0].port1.onmessage).toBeNull();
  channels[1].reply({ version: '1.2.3', build: 'invalid/identifier' });
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
  workers.controller = worker();
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  expect(screen.getByText('offlineVersionChecking')).toBeVisible();
  act(() => vi.advanceTimersByTime(3000));
  expect(channels[2].port1.close).toHaveBeenCalledOnce();
  expect(channels[2].port1.onmessage).toBeNull();
  channels[2].reply({ version: '1.2.3', build: 'late_001' });
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
  expect(screen.queryByText(/late_001|buildMatch|buildMismatch/)).toBeNull();
});

it('keeps the verified version on restore until the controller changes', () => {
  const { workers, channels } = browser();
  render(<OfflineVersion />);
  channels[0].reply({ version: '1.2.3', build: 'previous' });
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(screen.getByText('v1.2.3 · previous')).toBeVisible();
  workers.controller = worker();
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow')));
  expect(channels).toHaveLength(1);
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(screen.getByText('offlineVersionChecking')).toBeVisible();
  expect(screen.queryByText(/previous/)).toBeNull();
  channels[1].reply({ version: '1.2.4', build: 'NEWBUILD' });
  expect(screen.getByText('v1.2.4 · NEWBUILD')).toBeVisible();
});

it('keeps the row visible until the first controller takes over', () => {
  const workers = Object.assign(new EventTarget(), {
    controller: null as ReturnType<typeof worker> | null,
  });
  vi.stubGlobal('navigator', { serviceWorker: workers });
  const channels = stubBuildChannels();
  render(<OfflineVersion />);
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
  workers.controller = worker();
  act(() => workers.dispatchEvent(new Event('controllerchange')));
  expect(screen.getByText('offlineVersionChecking')).toBeVisible();
  channels[0].reply({ version: '1.2.3', build: 'first_01' });
  expect(screen.getByText('v1.2.3 · first_01')).toBeVisible();
});

it('shows that the version is unavailable when access is denied', () => {
  vi.stubGlobal('navigator', {
    get serviceWorker() {
      throw new Error('Storage unavailable');
    },
  });
  render(<OfflineVersion />);
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
});

it('leaves the checking state when MessageChannel is unavailable', () => {
  browser();
  vi.stubGlobal('MessageChannel', undefined);
  render(<OfflineVersion />);
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
});

it('does not replace the page version with a guess when messaging is unavailable', () => {
  const { active, channels } = browser();
  active.postMessage.mockImplementation(() => {
    throw new Error('Worker stopped');
  });
  render(<OfflineVersion />);
  expect(channels[0].port1.close).toHaveBeenCalledOnce();
  expect(channels[0].port2.close).toHaveBeenCalledOnce();
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
  expect(screen.queryByText(/buildMatch|buildMismatch/)).toBeNull();
});
