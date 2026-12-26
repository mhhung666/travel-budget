import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  count: vi.fn(),
  retry: vi.fn(),
  mark: vi.fn(),
  push: vi.fn(),
}));
vi.mock('@/hooks/queries', () => ({
  useCollections: mocks.read,
  useFriends: mocks.read,
  useExpenseComments: mocks.read,
  useNotificationList: mocks.read,
  useUnreadNotificationCount: mocks.count,
  useNotificationPushSync: vi.fn(),
  useFriendMutations: () => ({ accept: {}, decline: {}, remove: {} }),
  useCommentMutations: () => ({ create: {}, remove: {} }),
  useNotificationMutations: () => ({
    markRead: { reset: vi.fn(), mutate: mocks.mark },
    markAllRead: { reset: vi.fn() },
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/collections/FlightsTab', () => ({
  FlightsTab: () => <p>flights-content</p>,
}));
vi.mock('@/components/collections/StaysTab', () => ({ StaysTab: () => null }));
vi.mock('@/components/collections/CountriesTab', () => ({ CountriesTab: () => null }));
vi.mock('@/components/collections/BadgesTab', () => ({ BadgesTab: () => null }));
import { CollectionsView } from '@/components/collections/CollectionsView';
import { FriendsSection } from '@/components/friends/FriendsSection';
import { ExpenseComments } from '@/components/expenses/ExpenseComments';
import { NotificationBell } from '@/components/notifications/NotificationBell';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockReturnValue({
    data: undefined,
    isError: true,
    isLoading: false,
    refetch: mocks.retry,
  });
  mocks.count.mockReturnValue({ data: 0, refetch: vi.fn() });
});
afterEach(cleanup);

describe.each([
  { name: 'collections', Page: CollectionsView },
  { name: 'friends', Page: FriendsSection },
  {
    name: 'comments',
    Page: () => (
      <ExpenseComments tripId="trip" expenseId="expense" currentUserId="user" isAdmin={false} />
    ),
  },
])('$name consumer', ({ Page }) => {
  it('renders a retry action instead of an empty list or permanent skeleton', () => {
    render(<Page />);
    expect(screen.getByText('queryLoadFailed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    expect(mocks.retry).toHaveBeenCalledOnce();
  });
});

it('preserves the collections tabs after a failed refresh', () => {
  mocks.read.mockReturnValue({
    data: { flights: [], stays: [], countries: [] },
    isError: true,
    refetch: mocks.retry,
  });
  render(<CollectionsView />);
  expect(screen.getByText('queryRefreshFailed')).toBeInTheDocument();
  expect(screen.getByText('flights-content')).toBeInTheDocument();
});

it('opens the draft inbox without marking a notification as read', () => {
  render(<NotificationBell />);
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  fireEvent.click(screen.getByRole('button', { name: 'assistantDrafts' }));
  expect(mocks.push).toHaveBeenCalledWith('/settings/assistants#pending-reviews');
  expect(mocks.mark).not.toHaveBeenCalled();
});

it('offers notification-list retry when opening a failed panel, not an empty inbox', () => {
  render(<NotificationBell />);
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  expect(screen.getByText('queryLoadFailed')).toBeInTheDocument();
  expect(screen.queryByText('empty')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(mocks.retry).toHaveBeenCalledOnce();
});

const inbox = {
  unreadCount: 0,
  items: [
    {
      id: 'my-notification',
      type: 'expense_added',
      read: true,
      tripName: 'Private trip',
      actorName: 'A',
      description: 'Private expense',
      tripId: 'original',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
};
it.each([{ isFetching: true }, { isError: true }, { isPaused: true }])(
  'hides old notification data until the new view succeeds (%j)',
  (status) => {
    mocks.read.mockReturnValue({ data: inbox, refetch: mocks.retry, ...status });
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole('button', { name: 'title' }));
    expect(screen.queryByText(/Private trip/)).not.toBeInTheDocument();
    expect(screen.queryByText('empty')).not.toBeInTheDocument();
  }
);
it('revalidates read notifications and ignores a late result after closing the panel', () => {
  mocks.read.mockReturnValue({ data: inbox, refetch: mocks.retry });
  render(<NotificationBell />);
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  fireEvent.click(screen.getByText(/Private trip/));
  expect(mocks.mark).toHaveBeenCalledWith('my-notification', expect.anything());
  expect(mocks.push).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  mocks.mark.mock.calls[0][1].onSuccess({ target: 'expenses', tripId: 'original' });
  expect(mocks.push).not.toHaveBeenCalled();
});
