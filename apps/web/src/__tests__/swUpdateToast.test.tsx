import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/toaster';
import { toast } from '@/hooks/use-toast';
import { stubBuildChannels } from '@/test/offlineBuild';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, build?: { version: string; build: string }) =>
    key === 'updateTarget' ? `${key} ${build?.version} · ${build?.build}` : key,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

function worker() {
  return Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
}

function browser({ online = true, first = false } = {}) {
  const active = first ? null : Object.assign(worker(), { state: 'activated' });
  const next = worker();
  const registration = Object.assign(new EventTarget(), {
    active,
    installing: null as typeof next | null,
    waiting: null as typeof next | null,
    update: vi.fn().mockResolvedValue(undefined),
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: active,
    getRegistration: vi.fn().mockResolvedValue(registration),
    ready: Promise.resolve(registration),
  });
  vi.stubGlobal('navigator', { serviceWorker, onLine: online });

  function finish() {
    registration.installing = null;
    registration.waiting = next;
    next.state = 'installed';
    next.dispatchEvent(new Event('statechange'));
  }
  return { serviceWorker, registration, next, finish, channels: stubBuildChannels() };
}

function viewport() {
  return within(document.querySelector<HTMLElement>('.toast-viewport')!);
}

function clickUpdate() {
  expect(fireEvent.click(viewport().getByRole('button', { name: 'updateAction' }))).toBe(false);
}

async function start() {
  const view = render(<Toaster />);
  await act(async () => {});
  return view;
}

it('shows an in-flight update and still offers the action without MessageChannel', async () => {
  const { registration, next, finish } = browser();
  vi.stubGlobal('MessageChannel', undefined);
  registration.installing = next;
  await start();
  expect(registration.update).not.toHaveBeenCalled();
  expect(viewport().getByText('updateDownloading')).toBeVisible();
  expect(viewport().queryByText('updateAction')).toBeNull();
  act(() => {
    finish();
    registration.dispatchEvent(new Event('updatefound'));
  });
  expect(viewport().getByText('updateTitle')).toBeVisible();
  expect(viewport().getByText('updateDescription')).toBeVisible();
  expect(viewport().queryByText('updateDownloading')).toBeNull();
  expect(next.postMessage).not.toHaveBeenCalled();
  clickUpdate();
  expect(viewport().getByText('updateApplying')).toBeVisible();
  expect(viewport().queryByText('updateAction')).toBeNull();
  expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
});

it('checks once at online startup and still observes later updates if the check fails', async () => {
  const { registration, next, finish } = browser();
  registration.update.mockRejectedValueOnce(new Error('network lost'));
  const app = (
    <StrictMode>
      <Toaster />
    </StrictMode>
  );
  const view = render(app);
  await act(async () => {});
  view.rerender(
    <StrictMode>
      <Toaster />
    </StrictMode>
  );
  await act(async () => {});
  expect(registration.update).toHaveBeenCalledOnce();
  expect(viewport().queryByText('updateTitle')).toBeNull();
  registration.installing = next;
  act(() => registration.dispatchEvent(new Event('updatefound')));
  act(finish);
  expect(viewport().getByText('updateTitle')).toBeVisible();
});

it('detects an already waiting update offline and retires the prompt when another tab applies it', async () => {
  const { registration, serviceWorker, next, finish } = browser({ online: false });
  finish();
  await start();
  expect(viewport().getByText('updateTitle')).toBeVisible();
  expect(registration.update).not.toHaveBeenCalled();
  registration.waiting = null;
  serviceWorker.controller = next;
  act(() => serviceWorker.dispatchEvent(new Event('controllerchange')));
  expect(viewport().queryByText('updateTitle')).toBeNull();
  expect(next.postMessage.mock.calls.map(([message]) => message.type)).toEqual([
    'GET_OFFLINE_BUILD',
  ]);
});

it('does not treat the first installation as an update', async () => {
  const { registration, next, finish } = browser({ first: true });
  registration.installing = next;
  await start();
  expect(viewport().queryByText('updateDownloading')).toBeNull();
  act(finish);
  expect(registration.update).not.toHaveBeenCalled();
  expect(viewport().queryByText('updateTitle')).toBeNull();
});

it.each(['controller', 'activation'])(
  'waits for both signals when %s comes first',
  async (first) => {
    const { serviceWorker, next, finish } = browser();
    finish();
    await start();
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload }, setTimeout, clearTimeout });
    try {
      clickUpdate();
      const control = () => {
        serviceWorker.controller = next;
        serviceWorker.dispatchEvent(new Event('controllerchange'));
      };
      const activate = () => {
        next.state = 'activated';
        next.dispatchEvent(new Event('statechange'));
      };
      const events = first === 'controller' ? [control, activate] : [activate, control];
      events[0]();
      expect(reload).not.toHaveBeenCalled();
      events[1]();
      activate();
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  }
);

it.each(['timeout', 'suspended timer', 'input'])(
  'preserves the document after %s even when the worker takes control later',
  async (reason) => {
    vi.useFakeTimers();
    const { serviceWorker, next, finish } = browser();
    finish();
    const view = await start();
    clickUpdate();
    if (reason === 'input') {
      const field = view.container.appendChild(document.createElement('input'));
      const onEdit = vi.fn(() => viewport().queryByText('updateApplying') !== null);
      field.addEventListener('input', onEdit);
      fireEvent.input(field);
      expect(onEdit).toHaveReturnedWith(true);
    } else if (reason === 'timeout') {
      act(() => vi.advanceTimersByTime(4_999));
      expect(viewport().getByText('updateApplying')).toBeVisible();
      act(() => vi.advanceTimersByTime(1));
    } else {
      vi.setSystemTime(Date.now() + 6_000);
    }
    const reload = vi.fn();
    act(() => {
      const original = window;
      vi.stubGlobal('window', { location: { reload }, clearTimeout });
      try {
        serviceWorker.controller = next;
        next.state = 'activated';
        serviceWorker.dispatchEvent(new Event('controllerchange'));
        next.dispatchEvent(new Event('statechange'));
      } finally {
        vi.stubGlobal('window', original);
      }
      vi.advanceTimersByTime(5_000);
    });
    expect(reload).not.toHaveBeenCalled();
    expect(viewport().getByText('updateDeferred')).toBeVisible();
  }
);

it('observes later installs even when Serwist registers after the initial lookup', async () => {
  const { registration, serviceWorker, next, finish } = browser();
  serviceWorker.getRegistration.mockResolvedValueOnce(undefined);
  await start();
  expect(registration.update).not.toHaveBeenCalled();
  registration.installing = next;
  act(() => registration.dispatchEvent(new Event('updatefound')));
  act(finish);
  expect(viewport().getByText('updateTitle')).toBeVisible();
});

it('leaves offline and unmounted pages alone', async () => {
  const { registration, next, finish } = browser({ online: false });
  const view = await start();
  expect(registration.update).not.toHaveBeenCalled();
  registration.installing = next;
  act(() => registration.dispatchEvent(new Event('updatefound')));
  view.unmount();
  finish();
  expect(screen.queryByText('updateTitle')).toBeNull();
});

it('allows the page to start if the browser denies registration access', async () => {
  const { serviceWorker } = browser();
  serviceWorker.getRegistration.mockRejectedValueOnce(new DOMException('Denied', 'SecurityError'));
  await start();
  expect(viewport().queryByText('updateTitle')).toBeNull();
});

it('resumes the same prompt after an expense message without resurrecting a dismissal', async () => {
  vi.useFakeTimers();
  const { registration, finish } = browser();
  finish();
  await start();
  act(() => vi.advanceTimersByTime(15_000));
  expect(viewport().getByText('updateTitle')).toBeVisible();
  let message!: ReturnType<typeof toast>;
  act(() => {
    message = toast({ title: 'expenseSaved' });
  });
  expect(viewport().getByText('expenseSaved')).toBeVisible();
  expect(viewport().queryByText('updateTitle')).toBeNull();
  act(() => message.dismiss());
  act(() => vi.advanceTimersByTime(501));
  expect(viewport().getByText('updateTitle')).toBeVisible();
  fireEvent.click(viewport().getByRole('button', { name: 'close' }));
  act(() => registration.dispatchEvent(new Event('updatefound')));
  expect(viewport().queryByText('updateTitle')).toBeNull();
});

it('drops a failed download and detects a new candidate when connectivity returns', async () => {
  const { registration, next, serviceWorker } = browser({ online: false });
  registration.installing = next;
  await start();
  expect(viewport().getByText('updateDownloading')).toBeVisible();
  next.state = 'redundant';
  registration.installing = null;
  act(() => next.dispatchEvent(new Event('statechange')));
  expect(viewport().queryByText('updateDownloading')).toBeNull();
  vi.stubGlobal('navigator', { serviceWorker, onLine: true });
  registration.update.mockImplementationOnce(async () => {
    registration.waiting = Object.assign(worker(), { state: 'installed' });
  });
  await act(async () => {
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
  });
  expect(registration.update).toHaveBeenCalledOnce();
  expect(viewport().getByText('updateTitle')).toBeVisible();
});

it('rechecks a page restored from the back-forward cache without polling during navigation', async () => {
  const { registration } = browser();
  await start();
  await act(async () => {
    window.dispatchEvent(new PageTransitionEvent('pageshow'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  expect(registration.update).toHaveBeenCalledTimes(2);
});

it('only applies the current worker when another download replaces a waiting update', async () => {
  const { registration, finish, next } = browser();
  finish();
  await start();
  const newer = worker();
  registration.installing = newer;
  act(() => registration.dispatchEvent(new Event('updatefound')));
  registration.installing = null;
  registration.waiting = newer;
  newer.state = 'installed';
  act(() => newer.dispatchEvent(new Event('statechange')));
  clickUpdate();
  expect(next.postMessage.mock.calls.map(([message]) => message.type)).toEqual([
    'GET_OFFLINE_BUILD',
  ]);
  expect(newer.postMessage.mock.calls.map(([message]) => message.type)).toEqual([
    'GET_OFFLINE_BUILD',
    'SKIP_WAITING',
  ]);
});

it('identifies the waiting build, never the controller or a replaced candidate', async () => {
  const { registration, next, finish, channels } = browser();
  registration.installing = next;
  await start();
  expect(channels).toHaveLength(0);
  act(finish);
  expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'GET_OFFLINE_BUILD' }, [
    channels[0].port2,
  ]);
  expect(registration.active?.postMessage).not.toHaveBeenCalled();
  expect(viewport().getByText('updateDescription')).toBeVisible();
  channels[0].reply({ version: '1.2.3', build: 'first_01' });
  expect(viewport().getByText('updateTarget 1.2.3 · first_01')).toBeVisible();
  const newer = Object.assign(worker(), { state: 'installed' });
  registration.waiting = newer;
  act(() => registration.dispatchEvent(new Event('updatefound')));
  expect(viewport().queryByText(/first_01/)).toBeNull();
  channels[1].reply({ version: '1.2.3', build: 'second02' });
  expect(viewport().getByText('updateTarget 1.2.3 · second02')).toBeVisible();
  clickUpdate();
  expect(next.postMessage).toHaveBeenCalledOnce();
  expect(newer.postMessage).toHaveBeenCalledTimes(2);
  expect(newer.postMessage).toHaveBeenLastCalledWith({ type: 'SKIP_WAITING' });
});

it('keeps update available when a waiting worker is silent and ignores a late reply', async () => {
  vi.useFakeTimers();
  const { next, finish, channels } = browser();
  finish();
  await start();
  expect(viewport().getByRole('button', { name: 'updateAction' })).toBeEnabled();
  act(() => vi.advanceTimersByTime(3000));
  expect(channels[0].port1.onmessage).toBeNull();
  channels[0].reply({ version: '1.2.3', build: 'late_001' });
  expect(viewport().getByText('updateDescription')).toBeVisible();
  clickUpdate();
  expect(next.postMessage).toHaveBeenLastCalledWith({ type: 'SKIP_WAITING' });
});
