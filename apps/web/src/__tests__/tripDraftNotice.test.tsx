import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TripDraftNotice } from '@/components/trips/detail/TripDraftNotice';
import { tripKeys } from '@/hooks/queries/keys';

const state = vi.hoisted(() => ({ read: vi.fn(), scope: 'user:alice', online: true }));
vi.mock('@/actions/tripDrafts.actions', () => ({ getTripDrafts: state.read }));
vi.mock('@/components/providers/QueryProvider', () => ({ usePrivateScope: () => state.scope }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => state.online }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({
    children,
    href,
    onNavigate,
  }: {
    children: ReactNode;
    href: string;
    onNavigate: () => void;
  }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onNavigate();
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => (key: string, values?: { count?: number; date?: string }) =>
    [key, values?.count ?? values?.date].filter(Boolean).join(' '),
}));

let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  state.read.mockReset();
  state.online = true;
  state.scope = 'user:alice';
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const page = (id = 'one') => (
  <QueryClientProvider client={client}>
    <TripDraftNotice tripId={id} routeId="shortlink" />
  </QueryClientProvider>
);
const draft = (label: string, life = 200_000) => ({
  label,
  href: '/settings/assistants/itinerary/' + label,
  expiresAt: new Date(Date.now() + life).toISOString(),
});
const active = () => screen.queryByRole('region');

it('links directly to reviews, reveals the rest on demand and removes entries at their deadlines', async () => {
  const first = draft('first', 1000);
  state.read.mockResolvedValue({
    success: true,
    data: [first, draft('second', 2000), draft('third', 2000)],
  });
  render(page());
  await advance(10);
  expect(active()).toHaveAccessibleName('pendingAiDrafts 3');
  const link = screen.getByRole('link', { name: /first/ });
  expect(link).toHaveAttribute('href', first.href + '?from=trip');
  expect(link.querySelector('time')).toHaveAttribute('datetime', first.expiresAt);
  const remaining = screen.getByText('otherDrafts 1');
  expect(remaining.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(remaining);
  expect(screen.getByText('third')).toBeVisible();
  await advance(989);
  expect(link).toBeVisible();
  await advance(1);
  expect(active()).toHaveAccessibleName('pendingAiDrafts 2');
  expect(screen.queryByText('first')).toBeNull();
  expect(screen.queryByText(/otherDrafts/)).toBeNull();
  expect(screen.getByText('third')).toBeVisible();
  await advance(1000);
  expect(active()).toBeNull();
  expect(state.read).toHaveBeenCalledTimes(1);
});

it('refreshes both trip URLs after review, leaving unrelated trips fresh', async () => {
  state.read.mockResolvedValue({ success: true, data: [draft('first')] });
  for (const id of ['one', 'shortlink', 'another']) client.setQueryData(tripKeys.itinerary(id), []);
  client.setQueryData(tripKeys.list, []);
  render(page());
  await advance(10);
  expect(client.getQueryState(tripKeys.itinerary('one'))?.isInvalidated).toBe(false);
  fireEvent.click(screen.getByRole('link'));
  for (const id of ['one', 'shortlink'])
    expect(client.getQueryState(tripKeys.itinerary(id))?.isInvalidated).toBe(true);
  expect(client.getQueryState(tripKeys.list)?.isInvalidated).toBe(true);
  expect(client.getQueryState(tripKeys.itinerary('another'))?.isInvalidated).toBe(false);
});

it('checks for new work while connected and hides stale links on access changes', async () => {
  state.read
    .mockResolvedValueOnce({ success: true, data: [] })
    .mockResolvedValueOnce({ success: true, data: [draft('first')] })
    .mockResolvedValue({ success: false, code: 'FORBIDDEN', error: 'FORBIDDEN' });
  render(page());
  await advance(10);
  expect(active()).toBeNull();
  await advance(60_000);
  expect(active()).toHaveAccessibleName('pendingAiDrafts 1');
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await advance(20);
  expect(active()).toBeNull();
  expect(state.read).toHaveBeenCalledTimes(3);
});

it('does not poll without an applicable connection, and never shows cached links for a new trip or account', async () => {
  state.read
    .mockResolvedValueOnce({ success: true, data: [draft('first')] })
    .mockResolvedValue({ success: true, data: null });
  const view = render(page());
  await advance(20);
  expect(active()).toBeVisible();
  view.rerender(page('two'));
  expect(active()).toBeNull();
  await advance(120_000);
  expect(state.read).toHaveBeenCalledTimes(2);
  state.scope = 'user:bob';
  view.rerender(page('two'));
  await advance(10);
  expect(active()).toBeNull();
  expect(state.read).toHaveBeenCalledTimes(3);
});

it('skips anonymous and offline reads and leaves no empty notice', async () => {
  state.scope = '';
  const view = render(page());
  await advance(20);
  state.scope = 'user:alice';
  state.online = false;
  view.rerender(page());
  await advance(20);
  expect(state.read).not.toHaveBeenCalled();
  expect(view.container).toBeEmptyDOMElement();
});
