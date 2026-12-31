import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Loading from '@/app/(app)/loading';
import { tripKeys } from '@/hooks/queries/keys';

const path = vi.hoisted(() => vi.fn());
const authenticated = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/i18n/navigation', () => ({ usePathname: path }));
vi.mock('@/components/providers/QueryProvider', () => ({ useAuthenticatedSession: authenticated }));
afterEach(cleanup);

it('shows the first map step before the nested route loads', () => {
  path.mockReturnValue('/map');
  render(<Loading />);
  expect(screen.getByRole('status', { name: 'loadingData' })).toHaveAttribute('data-immediate');
});

it.each([
  ['/trips/test', 'max-w-4xl'],
  ['/trips/test/', 'max-w-4xl'],
  ['/trips/test/expenses/', 'max-w-3xl'],
  ['/trips/test/settlement', 'max-w-6xl'],
  ['/trips/test/stats', 'max-w-6xl'],
  ['/trips/test/notes', 'max-w-3xl'],
  ['/trips/test/checklists', 'max-w-3xl'],
  ['/trips/test/album', 'max-w-5xl'],
  ['/stats', 'max-w-7xl'],
  ['/stats/', 'max-w-7xl'],
  ['/settings', 'max-w-2xl'],
  ['/settings/', 'max-w-2xl'],
])('streams the immediate layout for %s', (pathname, width) => {
  path.mockReturnValue(pathname);
  render(<Loading />);
  const status = screen.getByRole('status', { name: 'loading' });
  expect(status).toHaveAttribute('data-immediate', 'true');
  expect(status).toHaveClass(width);
  expect(screen.queryByRole('button')).toBeNull();
});

it('reserves the album controls without implying a photo count or an empty result', () => {
  path.mockReturnValue('/trips/test/album');
  render(<Loading />);
  const preview = screen.getByRole('status', { name: 'loading' });
  expect(preview.querySelector('.aspect-square, button, a, img')).toBeNull();
  expect(preview).not.toHaveTextContent('emptyState');
  expect(preview.firstChild).toHaveAttribute('aria-hidden', 'true');
});

it('starts a direct visit with one expense row or a neutral report before membership resolves', () => {
  path.mockReturnValue('/trips/test/expenses');
  const view = render(<Loading />);
  expect(screen.getByRole('status').querySelectorAll('li')).toHaveLength(1);
  path.mockReturnValue('/trips/test/stats');
  view.rerender(<Loading />);
  const report = screen.getByRole('status');
  expect(report.querySelector('.grid, .border-dashed, [data-copy]')).toBeNull();
  expect(report.querySelectorAll('.rounded-xl, .rounded-2xl')).toHaveLength(2);
});

function renderTrips(client = new QueryClient(), pathname = '/trips') {
  path.mockReturnValue(pathname);
  return render(
    <QueryClientProvider client={client}>
      <Loading />
    </QueryClientProvider>
  ).container;
}

it.each(['/trips', '/trips/'])('shows a short first batch immediately on %s', (pathname) => {
  const container = renderTrips(undefined, pathname);
  expect(screen.getByRole('status', { name: 'card.loading' })).toHaveAttribute('data-immediate');
  expect(container.querySelectorAll('[data-trip-card-skeleton]')).toHaveLength(2);
  expect(screen.queryByRole('link')).toBeNull();
});

it.each([
  [0, 0],
  [1, 1],
  [2, 2],
  [3, 3],
  [5, 5],
  [100, 6],
])('previews %i active trips without counting archived trips or fetching', (active, expected) => {
  const client = new QueryClient();
  client.setQueryData(tripKeys.list, [
    ...Array.from({ length: active }, () => ({ archived_at: null })),
    { name: 'Private trip', archived_at: '2026-01-01' },
  ]);
  const container = renderTrips(client);
  expect(container.querySelectorAll('[data-trip-card-skeleton]')).toHaveLength(expected);
  expect(container).not.toHaveTextContent('Private trip');
  expect(client.isFetching()).toBe(0);
});

it.each(['guest', 'invalidated', 'error'])('ignores a %s list snapshot', async (reason) => {
  const client = new QueryClient();
  client.setQueryData(tripKeys.list, [{ archived_at: null }]);
  if (reason === 'guest') authenticated.mockReturnValueOnce(false);
  if (reason === 'invalidated') await client.invalidateQueries({ queryKey: tripKeys.list });
  if (reason === 'error') {
    await client.prefetchQuery({
      queryKey: tripKeys.list,
      queryFn: () => Promise.reject(new Error('Access changed')),
    });
  }
  const container = renderTrips(client);
  expect(container.querySelectorAll('[data-trip-card-skeleton]')).toHaveLength(2);
});

it.each([
  ['/trips/test/activity', 'max-w-2xl'],
  ['/trips/test/settings', 'max-w-4xl'],
  ['/settings/assistants', 'max-w-3xl'],
])('keeps the usual delayed fallback for %s', (pathname, width) => {
  path.mockReturnValue(pathname);
  render(<Loading />);
  expect(screen.getByRole('status')).not.toHaveAttribute('data-immediate');
  expect(screen.getByRole('status')).toHaveClass(width);
});
