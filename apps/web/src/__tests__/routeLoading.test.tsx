import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Loading from '@/app/(app)/loading';

const path = vi.hoisted(() => vi.fn());
vi.mock('@/i18n/navigation', () => ({ usePathname: path }));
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
  ['/trips/test/album', 'max-w-6xl'],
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

it.each(['/trips', '/trips/'])('shows trip cards immediately on return to %s', (pathname) => {
  path.mockReturnValue(pathname);
  const { container } = render(<Loading />);
  expect(screen.getByRole('status', { name: 'card.loading' })).toHaveAttribute('data-immediate');
  expect(container.querySelectorAll('[data-trip-card-skeleton]')).toHaveLength(6);
  expect(screen.queryByRole('link')).toBeNull();
});

it.each(['/trips/test/activity', '/trips/test/settings', '/settings/assistants'])(
  'keeps the usual delayed fallback for %s',
  (pathname) => {
    path.mockReturnValue(pathname);
    render(<Loading />);
    expect(screen.getByRole('status')).not.toHaveAttribute('data-immediate');
  }
);
