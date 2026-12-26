import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTripPagePosition } from '@/hooks/useTripPagePosition';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('starts newly opened trips and tabs at the top without moving the current page', () => {
  const scroll = vi.fn();
  vi.stubGlobal('scrollTo', scroll);
  vi.stubGlobal('scrollY', 90);
  const { rerender } = renderHook(useTripPagePosition, { initialProps: '/trips' });
  rerender('/trips/t1');
  expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
  rerender('/trips/t1/expenses');
  expect(scroll).toHaveBeenCalledTimes(2);
  rerender('/trips/t1/expenses');
  rerender('/trips');
  expect(scroll).toHaveBeenCalledTimes(2);
});

it('leaves initial loads, activity targets, member anchors and browser history alone', () => {
  const scroll = vi.fn();
  vi.stubGlobal('scrollTo', scroll);
  vi.stubGlobal('scrollY', 90);
  const { rerender } = renderHook(useTripPagePosition, { initialProps: '/trips/t1/stats' });
  window.history.replaceState(null, '', '/trips/t1?activity=a1');
  rerender('/trips/t1');
  window.history.replaceState(null, '', '/trips/t1/settings#members');
  rerender('/trips/t1/settings');
  window.history.replaceState(null, '', '/trips/t1/stats');
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  rerender('/trips/t1/stats');
  expect(scroll).not.toHaveBeenCalled();
});
