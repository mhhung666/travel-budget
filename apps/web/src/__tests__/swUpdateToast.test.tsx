import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SwUpdateToast } from '@/components/pwa/SwUpdateToast';

const { toast, dismiss, update } = vi.hoisted(() => {
  const dismiss = vi.fn();
  const update = vi.fn();
  const toast = vi.fn((_options: { action: { props: { onClick: (event: Event) => void } } }) => ({
    dismiss,
    update,
  }));
  return { toast, dismiss, update };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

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
  const active = first ? null : worker();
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
  return { serviceWorker, registration, next, finish };
}

function clickUpdate() {
  const event = new Event('click', { cancelable: true });
  toast.mock.calls[0][0].action.props.onClick(event);
  return event;
}

async function start() {
  const view = render(<SwUpdateToast />);
  await act(async () => {});
  return view;
}

it('observes an install that started before the first screen mounted and waits for approval', async () => {
  const { registration, next, finish } = browser();
  registration.installing = next;
  await start();
  expect(registration.update).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
  finish();
  registration.dispatchEvent(new Event('updatefound'));
  expect(toast).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: 'updateTitle', duration: Infinity })
  );
  expect(next.postMessage).not.toHaveBeenCalled();
  expect(clickUpdate().defaultPrevented).toBe(true);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ action: undefined }));
  expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
});

it('checks once at online startup and still observes later updates if the check fails', async () => {
  const { registration, next, finish } = browser();
  registration.update.mockRejectedValueOnce(new Error('network lost'));
  const app = (
    <StrictMode>
      <SwUpdateToast />
    </StrictMode>
  );
  const view = render(app);
  await act(async () => {});
  view.rerender(
    <StrictMode>
      <SwUpdateToast />
    </StrictMode>
  );
  await act(async () => {});
  expect(registration.update).toHaveBeenCalledOnce();
  expect(toast).not.toHaveBeenCalled();
  registration.installing = next;
  registration.dispatchEvent(new Event('updatefound'));
  finish();
  expect(toast).toHaveBeenCalledOnce();
});

it('detects an already waiting update offline and retires the prompt when another tab applies it', async () => {
  const { registration, serviceWorker, next, finish } = browser({ online: false });
  finish();
  await start();
  expect(toast).toHaveBeenCalledOnce();
  expect(registration.update).not.toHaveBeenCalled();
  registration.waiting = null;
  serviceWorker.controller = next;
  serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(dismiss).toHaveBeenCalledOnce();
  clickUpdate();
  expect(next.postMessage).not.toHaveBeenCalled();
});

it('does not treat the first installation as an update', async () => {
  const { registration, next, finish } = browser({ first: true });
  registration.installing = next;
  await start();
  finish();
  expect(registration.update).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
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
      const onEdit = vi.fn(() => update.mock.calls.length);
      field.addEventListener('input', onEdit);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      expect(onEdit).toHaveReturnedWith(1);
    } else if (reason === 'timeout') {
      vi.advanceTimersByTime(4_999);
      expect(update).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(1);
    } else {
      vi.setSystemTime(Date.now() + 6_000);
    }
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload }, clearTimeout });
    try {
      serviceWorker.controller = next;
      next.state = 'activated';
      serviceWorker.dispatchEvent(new Event('controllerchange'));
      next.dispatchEvent(new Event('statechange'));
      vi.advanceTimersByTime(5_000);
      expect(reload).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(2);
      expect(update.mock.calls[1][0].description.props.children).toBe('updateDeferred');
    } finally {
      vi.unstubAllGlobals();
    }
  }
);

it('observes later installs even when Serwist registers after the initial lookup', async () => {
  const { registration, serviceWorker, next, finish } = browser();
  serviceWorker.getRegistration.mockResolvedValueOnce(undefined);
  await start();
  expect(registration.update).not.toHaveBeenCalled();
  registration.installing = next;
  registration.dispatchEvent(new Event('updatefound'));
  finish();
  expect(toast).toHaveBeenCalledOnce();
});

it('leaves offline and unmounted pages alone', async () => {
  const { registration, next, finish } = browser({ online: false });
  const view = await start();
  expect(registration.update).not.toHaveBeenCalled();
  registration.installing = next;
  registration.dispatchEvent(new Event('updatefound'));
  view.unmount();
  finish();
  expect(toast).not.toHaveBeenCalled();
});

it('allows the page to start if the browser denies registration access', async () => {
  const { serviceWorker } = browser();
  serviceWorker.getRegistration.mockRejectedValueOnce(new DOMException('Denied', 'SecurityError'));
  await start();
  expect(toast).not.toHaveBeenCalled();
});
