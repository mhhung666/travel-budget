import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EmptyTripsState from '@/components/trips/EmptyTripsState';
import TripContextOverview from '@/components/trips/detail/TripContextOverview';
import { BottomTabBar } from '@/components/layout/BottomTabBar';
import { expectNoSeriousAxeViolations } from '@/test/axe';
import type { Trip } from '@/types';

const { trackNavigation, pathname } = vi.hoisted(() => ({
  pathname: vi.fn(() => '/trips'),
  trackNavigation: vi.fn(),
}));

vi.mock('@/lib/navigationEvents', () => ({
  trackNavigation,
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: pathname,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const trip: Trip = {
  id: 'trip-1',
  name: 'Accessibility trip',
  description: 'Trip details',
  start_date: '2026-07-01',
  end_date: '2026-07-05',
  destination_location: null,
  hash_code: 'abc123',
  created_at: '2026-06-01T00:00:00.000Z',
  archived_at: null,
  budget: null,
  legacy_budget: null,
  currency_settings: null,
};

describe('Phase 4 critical interaction accessibility', () => {
  it('keeps the empty-trip actions operable and axe-clean', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const onJoin = vi.fn();
    const { container } = render(<EmptyTripsState onCreate={onCreate} onJoin={onJoin} />);

    await expectNoSeriousAxeViolations(container);
    await user.click(screen.getByRole('button', { name: 'createFirstTrip' }));
    await user.click(screen.getByRole('button', { name: 'joinTrip' }));

    expect(onCreate).toHaveBeenCalledOnce();
    expect(onJoin).toHaveBeenCalledOnce();
  });

  it('opens compact trip details with keyboard-compatible controls', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const { container } = render(
      <TripContextOverview
        trip={trip}
        days={[]}
        todaySpent={0}
        isMember
        isAdmin
        onEdit={onEdit}
        onAddExpense={vi.fn()}
      />
    );

    expect(screen.queryByText('Trip details')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'moreDetails' }));
    expect(screen.queryByText('Trip details')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'edit' }));
    expect(onEdit).toHaveBeenCalledOnce();
    await expectNoSeriousAxeViolations(container);
  });

  it('leaves the exact page indicator to the trip tabs within a trip', () => {
    pathname.mockReturnValueOnce('/trips/abc123/expenses');
    const { container, rerender } = render(<BottomTabBar onQuickAdd={vi.fn()} />);
    expect(container.querySelector('[aria-current]')).toBeNull();
    rerender(<BottomTabBar onQuickAdd={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'trips' })).toHaveAttribute('aria-current', 'page');
  });

  it.each([
    ['/settings/friends', '/settings/friends'],
    ['/settings/notifications', '/settings'],
    ['/stats', '/settings'],
    ['/trips/abc123/stats', null],
  ])('has one global destination at %s unless a trip owns the active tab', (route, current) => {
    pathname.mockReturnValueOnce(route);
    const { container } = render(<BottomTabBar onQuickAdd={vi.fn()} requests={2} />);
    const links = [...container.querySelectorAll('[aria-current="page"]')];
    expect(links.map((node) => node.getAttribute('href'))).toEqual(current ? [current] : []);
    const friends = container.querySelector('a[href="/settings/friends"]');
    expect(friends).toHaveAccessibleDescription('pendingCount');
  });

  it('keeps global mobile navigation named and fires quick add once', async () => {
    const user = userEvent.setup();
    const onQuickAdd = vi.fn();
    const { container } = render(<BottomTabBar onQuickAdd={onQuickAdd} />);

    await expectNoSeriousAxeViolations(container);
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/trips',
      '/map',
      '/settings/friends',
      '/settings',
    ]);
    const add = screen.getByRole('button', { name: 'quickAdd' });
    expect(links[1].nextElementSibling).toBe(add);
    expect(links[2].previousElementSibling).toBe(add);
    await user.click(add);

    expect(onQuickAdd).toHaveBeenCalledOnce();
    expect(trackNavigation).toHaveBeenCalledWith('quick_add', 'mobile_tab');
  });
});
