import { use, useState, Suspense, type ComponentProps } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SettingsPage from '@/app/(app)/settings/page';
import { pageLink, usePageNavigation } from '@/components/layout/PageNavigation';
import { ROUTES } from '@/constants/routes';

const mocks = vi.hoisted(() => ({ push: vi.fn(), user: vi.fn(), online: true }));
vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  Link: ({ prefetch, ...props }: ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a {...props} data-prefetch={prefetch} />
  ),
}));
vi.mock('@/components/settings/CurrencyPreferenceRow', () => ({
  CurrencyPreferenceRow: () => <span>currency</span>,
}));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => mocks.online }));
vi.mock('@/hooks/useLogoutFlow', () => ({ useLogoutFlow: () => vi.fn() }));
vi.mock('@/hooks/queries', () => ({ useCurrentUser: mocks.user }));
vi.mock('@/lib/navigationEvents', () => ({ trackNavigation: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  mocks.online = true;
});

it.each([
  [ROUTES.STATS, 'max-w-7xl'],
  [ROUTES.SETTINGS, 'max-w-2xl'],
])('previews %s while the destination suspends and retires it on commit', async (href, width) => {
  const destination = Promise.withResolvers<string>();
  function Page() {
    const [navigating, navigate] = useState(false);
    const { open, preview } = usePageNavigation();
    mocks.push.mockImplementation(() => navigate(true));
    return (
      <>
        <button onClick={pageLink(open, ROUTES.TRIPS, href)}>go</button>
        {preview}
        {navigating ? use(destination.promise) : 'start'}
      </>
    );
  }

  render(
    <Suspense fallback="fallback">
      <Page />
    </Suspense>
  );
  await act(async () => screen.getByRole('button').click());
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(href);
  const status = screen.getByRole('status');
  expect(status).toHaveAttribute('data-immediate');
  expect(status).toHaveClass(width);
  await act(async () => destination.resolve('ready'));
  expect(screen.getByText('ready')).toBeVisible();
  expect(screen.queryByRole('status')).toBeNull();
});

it('leaves a warm statistics return to the router without flashing an optimistic preview', () => {
  const previews: string[] = [];
  const { result } = renderHook(() => {
    const route = usePageNavigation(true);
    if (route.preview && route.pending) previews.push(route.pending);
    return route;
  });
  act(() => result.current.open(ROUTES.STATS));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROUTES.STATS);
  expect(previews).toEqual([]);
  act(() => result.current.open(ROUTES.SETTINGS));
  expect(previews).toContain(ROUTES.SETTINGS);
});

it('does not take over active links or nested settings pages', () => {
  expect(pageLink(mocks.push, ROUTES.STATS, ROUTES.STATS)).toBeUndefined();
  expect(pageLink(mocks.push, ROUTES.SETTINGS, ROUTES.SETTINGS_ACCOUNT)).toBeUndefined();
  expect(mocks.push).not.toHaveBeenCalled();
});

it('uses the menu layout through restore and network read, then retains cached details', () => {
  const refetch = vi.fn();
  mocks.user.mockReturnValue({ data: undefined, isPending: true, refetch });
  const view = render(<SettingsPage />);
  const status = screen.getByRole('status');
  expect(status).toHaveAttribute('data-immediate');
  expect(status.querySelector('.rounded-full')).not.toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('currency')).toBeNull();
  mocks.user.mockReturnValue({ data: undefined, isFetching: true, refetch });
  view.rerender(<SettingsPage />);
  expect(screen.getByRole('status')).toBe(status);
  mocks.user.mockReturnValue({
    data: { id: 'u', username: 'ux', display_name: 'Traveler' },
    isFetching: true,
    refetch,
  });
  view.rerender(<SettingsPage />);
  expect(screen.getByText('Traveler')).toBeVisible();
  expect(screen.getByText('currency')).toBeVisible();
  expect(view.container.querySelector('.page-placeholder')).toBeNull();
  mocks.user.mockReturnValue({ data: null, refetch });
  view.rerender(<SettingsPage />);
  expect(screen.queryByText('Traveler')).toBeNull();
  expect(screen.getByRole('link', { name: 'login' })).toHaveAttribute('href', ROUTES.LOGIN);
});

it('retains both build rows when the browser has no offline worker', () => {
  vi.stubEnv('APP_BUILD_ID', 'P4gE-012');
  mocks.user.mockReturnValue({ data: { id: 'u', username: 'ux', display_name: 'Traveler' } });
  render(<SettingsPage />);
  expect(screen.getByText('version · P4gE-012')).toBeVisible();
  expect(screen.getByText('offlineVersionUnavailable')).toBeVisible();
  expect(screen.queryByText('offlineVersion')).toBeNull();
});

it('leaves a retry or offline explanation when there is no profile to display', () => {
  vi.stubEnv('APP_BUILD_ID', 'local123');
  const refetch = vi.fn();
  mocks.user.mockReturnValue({ data: undefined, isError: true, refetch });
  const view = render(<SettingsPage />);
  expect(screen.getByText('version · local123')).toBeVisible();
  const retry = screen.getByRole('button', { name: 'retry' });
  expect(screen.getByRole('alert')).toContainElement(retry);
  fireEvent.click(retry);
  expect(refetch).toHaveBeenCalledOnce();
  mocks.online = false;
  mocks.user.mockReturnValue({ data: undefined, isPaused: true, refetch });
  view.rerender(<SettingsPage />);
  expect(screen.getByText('queryOfflineMissing')).toBeVisible();
  expect(screen.getByText('version · local123')).toBeVisible();
  expect(view.container.querySelector('.page-placeholder')).toBeNull();
});

it('keeps the build visible without showing stale account details after a failed refresh', () => {
  vi.stubEnv('APP_BUILD_ID', 'local123');
  const refetch = vi.fn();
  const data = { id: 'u', username: 'ux', display_name: 'Traveler' };
  mocks.user.mockReturnValue({ data, isError: true, refetch });
  const view = render(<SettingsPage />);
  expect(screen.getByText('version · local123')).toBeVisible();
  expect(screen.queryByText('Traveler')).toBeNull();
  expect(screen.queryByText('currency')).toBeNull();
  expect(screen.getByText('queryLoadFailed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(refetch).toHaveBeenCalledOnce();
  mocks.user.mockReturnValue({ data, refetch });
  view.rerender(<SettingsPage />);
  expect(screen.getByText('Traveler')).toBeVisible();
  expect(screen.getByText('version · local123')).toBeVisible();
  expect(screen.queryByText('queryLoadFailed')).toBeNull();
});

it('groups security, preferences and personal pages with a single profile link and separate logout', () => {
  mocks.user.mockReturnValue({ data: { id: 'u', username: 'ux', display_name: 'Traveler' } });
  const { container } = render(<SettingsPage />);
  const account = within(screen.getByRole('region', { name: 'accountSecurity' }));
  expect(account.getByText('@ux')).toBeVisible();
  expect(container.querySelectorAll('a[href="/settings/account"]')).toHaveLength(1);
  expect(account.getByText('password.title')).toHaveAttribute('href', ROUTES.SETTINGS_SECURITY);
  expect(account.getByText('sessions.title')).toHaveAttribute('href', ROUTES.SETTINGS_SESSIONS);
  expect(account.getByText('sessions.title')).toHaveAttribute('data-prefetch', 'false');
  expect(account.getByText('deletion.title')).toHaveAttribute(
    'href',
    ROUTES.SETTINGS_DELETE_ACCOUNT
  );
  const deletion = account.getByRole('link', { name: 'deletion.title' });
  expect(deletion).toHaveAttribute('data-prefetch', 'false');
  expect(deletion).toHaveClass('text-destructive');
  expect(deletion.querySelector('svg')).not.toHaveClass('text-primary');
  expect(account.getByText('sessions.title')).not.toHaveClass('text-destructive');
  expect(account.getByText('entry')).toHaveAttribute('href', ROUTES.SETTINGS_ASSISTANTS);
  expect(account.getByText('entry')).toHaveAttribute('data-prefetch', 'false');
  expect(account.getByText('password.title')).not.toHaveAttribute('data-prefetch', 'false');
  const preferences = within(screen.getByRole('region', { name: 'preferences' }));
  expect(preferences.getByText('currency')).toBeVisible();
  expect(preferences.getByText('notifications.title')).toHaveAttribute(
    'href',
    ROUTES.SETTINGS_NOTIFICATIONS
  );
  expect(preferences.getByText('appearance.title')).toHaveAttribute(
    'href',
    ROUTES.SETTINGS_APPEARANCE
  );
  const more = within(screen.getByRole('region', { name: 'more' }));
  fireEvent.click(more.getByRole('button', { name: 'stats' }));
  expect(mocks.push).toHaveBeenCalledWith(ROUTES.STATS);
  expect(screen.getByRole('button', { name: 'logout' }).closest('section')).toBeNull();
});
