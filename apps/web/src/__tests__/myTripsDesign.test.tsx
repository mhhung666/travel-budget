import type * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TripWithMembers } from '@/types';
import { localDateKey } from '@/lib/tripStatus';
import { tripKeys } from '@/hooks/queries/keys';
vi.mock('@/hooks/queries/useTripShareEstimates', () => ({
  useTripShareEstimates: () => new Map(),
}));
import TripsPage from '@/app/(app)/trips/page';
import { ActionQueryError } from '@/lib/actionQuery';

const h = vi.hoisted(() => ({
  archive: vi.fn(),
  unarchive: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
  read: vi.fn(),
  online: true,
}));
vi.mock('@/hooks/queries', () => ({
  tripKeys: { list: ['trips'] },
  useTrips: () =>
    useQuery({ queryKey: ['trips'], queryFn: h.read, staleTime: Infinity, retry: false }),
  useTripArchiveMutations: () => ({
    archive: { mutateAsync: h.archive },
    unarchive: { mutateAsync: h.unarchive },
  }),
}));
vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: h.push }),
  Link: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => h.online }));
vi.mock('@/components/trips/DeferredDialogs', () => ({
  CreateTripDialog: () => null,
  JoinTripDialog: () => null,
  TripExpenseQuickAdd: ({ tripId }: { tripId: string }) => <div>expense-for-{tripId}</div>,
}));
const trip = (id: string, archived = false): TripWithMembers => ({
  id,
  name: `Long trip ${id} ${'完整旅行名稱 '.repeat(8)}`.trim(),
  hash_code: `code${id}`,
  description: 'Do not show this description',
  start_date: '2026-01-01',
  end_date: '2026-01-03',
  destination_location: null,
  created_at: '2026-01-01T00:00:00.000Z',
  archived_at: archived ? '2026-10-01T00:00:00Z' : null,
  budget: null,
  legacy_budget: null,
  currency_settings: null,
  member_count: 3,
  my_spent: 0,
  my_balance: 0,
  ledger: { baseCurrency: 'JPY', moneyScale: 2 },
});
let client: QueryClient;
let rows: TripWithMembers[];
beforeEach(() => {
  vi.clearAllMocks();
  h.online = true;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rows = [trip('a')];
  h.read.mockImplementation(async () => rows);
  client.setQueryData(tripKeys.list, rows);
});
afterEach(() => {
  cleanup();
  client.clear();
});
const mount = () =>
  render(
    <QueryClientProvider client={client}>
      <TripsPage />
    </QueryClientProvider>
  );
async function chooseArchive(id = 'a') {
  const card = document.querySelector(`[data-trip-card="${id}"]`) as HTMLElement;
  const user = userEvent.setup();
  await user.click(within(card).getByRole('button', { name: 'card.more' }));
  await user.click(
    screen.getByRole('menuitem', {
      name: rows.find((r) => r.id === id)?.archived_at ? 'unarchive' : 'archive',
    })
  );
  return screen.getByRole('alertdialog');
}
it('uses one header create and join, no FAB, complete names and independent links/actions', async () => {
  mount();
  expect(screen.getAllByRole('button', { name: 'createTrip' })).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'joinTrip' })).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'title' })).toBeVisible();
  const heading = screen.getByRole('heading', { name: rows[0].name });
  expect(heading.className).not.toMatch(/truncate|line-clamp/);
  const card = heading.closest('[data-trip-card]') as HTMLElement;
  const main = within(card).getByRole('link', { name: /card.openTrip/ });
  expect(main).toHaveAttribute('href', '/trips/codea');
  expect(within(main).queryByRole('button')).toBeNull();
  expect(screen.queryByText(rows[0].description!)).toBeNull();
  expect(within(card).getByText('card.myShare')).toBeVisible();
  expect(within(card).getByText('card.noBalance')).toBeVisible();
  expect(within(card).getAllByText(/JPY/)).toHaveLength(1);
  await userEvent.setup().click(screen.getByRole('button', { name: 'card.quickExpense' }));
  expect(h.push).not.toHaveBeenCalled();
  expect(screen.getByText('expense-for-codea')).toBeVisible();
});
it('shows a current trip once and keeps menu actions when switching to a search result', async () => {
  h.online = false;
  const date = localDateKey();
  rows = [{ ...trip('a'), name: 'Kyoto', start_date: date, end_date: date }, trip('b')];
  client.setQueryData(tripKeys.list, rows);
  mount();
  const card = () =>
    screen.getByRole('heading', { name: 'Kyoto' }).closest('[data-trip-card]') as HTMLElement;
  expect(screen.getByTestId('journey-pass')).toContainElement(card());
  expect(document.querySelectorAll('[data-trip-card="a"]')).toHaveLength(1);
  expect(within(card()).getByRole('button', { name: 'card.more' })).toBeVisible();
  expect(within(card()).getByRole('link', { name: /card.openTrip/ })).toHaveAttribute(
    'href',
    '/trips/codea'
  );
  const input = screen.getByRole('searchbox', { name: 'searchTrips' });
  fireEvent.change(input, { target: { value: 'kyoto' } });
  expect(screen.queryByTestId('journey-pass')).toBeNull();
  expect(document.querySelectorAll('[data-trip-card]')).toHaveLength(1);
  expect(within(card()).getByText('card.myShare')).toBeVisible();
  fireEvent.change(input, { target: { value: '' } });
  expect(screen.getByTestId('journey-pass')).toContainElement(card());
  expect(document.querySelectorAll('[data-trip-card]')).toHaveLength(2);
});

it('labels a stale ongoing trip until its corrected end date moves it out of the spotlight', async () => {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const before = {
    ...trip('a'),
    name: 'Kyoto',
    start_date: localDateKey(yesterday),
    end_date: localDateKey(now),
  };
  client.setQueryData(tripKeys.currentUser, null);
  client.setQueryData(tripKeys.list, [before]);
  await client.invalidateQueries({ queryKey: tripKeys.list, refetchType: 'none' });
  const read = Promise.withResolvers<TripWithMembers[]>();
  h.read.mockReturnValueOnce(read.promise);
  mount();
  const pass = screen.getByTestId('journey-pass');
  expect(within(pass).getByText('card.phase.ongoing')).toBeVisible();
  expect(screen.getByText('refreshingList')).toBeVisible();

  await act(async () => read.resolve([{ ...before, end_date: before.start_date }]));
  expect(await screen.findByRole('heading', { name: before.start_date.slice(0, 4) })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Kyoto' })).toBeVisible();
  expect(screen.queryByTestId('journey-pass')).toBeNull();
  expect(screen.queryByText('refreshingList')).toBeNull();
  expect(
    within(document.querySelector<HTMLElement>('[data-trip-card]')!).getByText('card.phase.past')
  ).toBeVisible();
});

it('updates the phase filter, group and status together after local midnight without a request', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-04-12T23:59:59'));
    h.online = false;
    const date = localDateKey();
    rows = [{ ...trip('a'), name: 'Kyoto', start_date: date, end_date: date }];
    client.setQueryData(tripKeys.list, rows);
    mount();
    expect(screen.getByText('queryOfflineCached')).toBeVisible();
    expect(screen.queryByText('refreshingList')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'sortAndFilter' }));
    fireEvent.change(screen.getByLabelText('tripPhase'), { target: { value: 'ongoing' } });
    expect(screen.getByText('Kyoto')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'currentGroup' })).toBeVisible();
    vi.setSystemTime(new Date('2026-04-13T00:00:01'));
    fireEvent.focus(window);
    expect(screen.queryByText('Kyoto')).toBeNull();
    fireEvent.change(screen.getByLabelText('tripPhase'), { target: { value: 'past' } });
    expect(screen.getByText('Kyoto')).toBeVisible();
    expect(screen.getByRole('heading', { name: '2026' })).toBeVisible();
    expect(
      within(document.querySelector<HTMLElement>('[data-trip-card]')!).getByText('card.phase.past')
    ).toBeVisible();
    expect(h.read).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('offers the only primary create in the truly empty state', () => {
  client.setQueryData(tripKeys.list, []);
  mount();
  expect(screen.getAllByRole('button', { name: 'createFirstTrip' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'createTrip' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'joinTrip' })).toHaveLength(1);
});
it('cancel names the selected trip and writes nothing, then restores heading focus', async () => {
  mount();
  const dialog = await chooseArchive();
  expect(within(dialog).getByText(rows[0].name)).toBeVisible();
  expect(within(dialog).getByText('archiveHint')).toBeVisible();
  await userEvent.setup().click(within(dialog).getByRole('button', { name: 'cancelArchive' }));
  expect(h.archive).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await waitFor(() => expect(screen.getByRole('heading', { name: 'title' })).toHaveFocus());
});
it('keeps a failed confirmation retryable, guards double send and prevents closing while sending', async () => {
  let reject!: (error: Error) => void;
  h.archive.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      })
  );
  mount();
  const dialog = await chooseArchive();
  const button = within(dialog).getByRole('button', { name: 'archive' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(h.archive).toHaveBeenCalledExactlyOnceWith('a');
  expect(within(dialog).getByRole('button', { name: 'cancelArchive' })).toBeDisabled();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.getByRole('alertdialog')).toBeVisible();
  await act(async () => reject(new Error('lost response')));
  expect(within(dialog).getByRole('alert')).toHaveTextContent('archiveFailed');
  expect(within(dialog).getByText(rows[0].name)).toBeVisible();
  h.archive.mockResolvedValueOnce({});
  await userEvent.setup().click(within(dialog).getByRole('button', { name: 'archive' }));
  expect(h.archive).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
});
it('restoring the last archived trip keeps its selected empty tab and focuses it', async () => {
  rows = [trip('a', true)];
  client.setQueryData(tripKeys.list, rows);
  h.unarchive.mockImplementation(async () => {
    rows = [{ ...rows[0], archived_at: null }];
    client.setQueryData(tripKeys.list, rows);
    return rows[0];
  });
  mount();
  await userEvent.setup().click(screen.getByRole('tab', { name: 'tabArchived (1)' }));
  const dialog = await chooseArchive();
  await userEvent.setup().click(within(dialog).getByRole('button', { name: 'unarchive' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  const tab = screen.getByRole('tab', { name: 'tabArchived (0)' });
  expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByText('noArchivedTrips')).toBeVisible();
  await waitFor(() => expect(tab).toHaveFocus());
});
it('does not send an old confirmation after its trip disappears or access is denied', async () => {
  mount();
  await chooseArchive();
  await act(async () => {
    client.setQueryData(tripKeys.list, []);
  });
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(h.archive).not.toHaveBeenCalled();
  await act(async () => {
    client.setQueryData(tripKeys.list, rows);
  });
  await waitFor(() => expect(screen.getByText(rows[0].name)).toBeVisible());
  await chooseArchive();
  h.read.mockRejectedValue(new ActionQueryError('Forbidden', 'FORBIDDEN'));
  await act(async () => {
    await client.refetchQueries({ queryKey: tripKeys.list });
  });
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.queryByText(rows[0].name)).toBeNull();
});
it('disables online-only header/archive controls offline', async () => {
  h.online = false;
  mount();
  expect(screen.getByRole('button', { name: 'createTrip' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'joinTrip' })).toBeDisabled();
  await userEvent.setup().click(screen.getByRole('button', { name: 'card.more' }));
  expect(screen.getByRole('menuitem', { name: 'archive' })).toHaveAttribute('data-disabled');
  expect(h.archive).not.toHaveBeenCalled();
});

it('keeps search, date order and phase local to each tab and preserves the quick expense target', async () => {
  const first = {
    ...trip('b'),
    name: 'Tokyo',
    start_date: '2020-01-03',
    end_date: '2020-01-03',
    destination_location: {
      name: 'Tokyo',
      names: { zh: '東京' },
      display_name: 'Tokyo, Japan',
      lat: 35,
      lon: 140,
    },
  };
  const latest = { ...trip('c'), name: 'Osaka', start_date: '2024-01-01', end_date: '2024-01-01' };
  const undated = { ...trip('d'), name: 'TBD', start_date: null, end_date: null };
  rows = [undated, latest, first, { ...trip('e', true), name: 'Old trip' }];
  client.setQueryData(tripKeys.list, rows);
  mount();
  const user = userEvent.setup();
  const search = () => screen.getByRole('searchbox', { name: 'searchTrips' });
  const cards = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>('[data-trip-card]'),
      (card) => card.dataset.tripCard
    );
  await user.click(screen.getByRole('button', { name: 'sortAndFilter' }));
  await user.selectOptions(screen.getByLabelText('sortTrips'), 'earliest');
  expect(cards()).toEqual(['b', 'c', 'd']);
  await user.selectOptions(screen.getByLabelText('sortTrips'), 'latest');
  expect(cards()).toEqual(['c', 'b', 'd']);
  await user.selectOptions(screen.getByLabelText('tripPhase'), 'unscheduled');
  expect(cards()).toEqual(['d']);
  await user.selectOptions(screen.getByLabelText('tripPhase'), 'all');
  await user.type(search(), '東京');
  expect(cards()).toEqual(['b']);
  await user.click(screen.getByRole('button', { name: 'card.quickExpense' }));
  expect(screen.getByText('expense-for-codeb')).toBeVisible();
  await user.click(screen.getByRole('tab', { name: 'tabArchived (1)' }));
  expect(search()).toHaveValue('');
  await user.type(search(), 'old');
  expect(cards()).toEqual(['e']);
  expect(screen.queryByRole('button', { name: 'card.quickExpense' })).toBeNull();
  await user.click(screen.getByRole('tab', { name: 'tabActive (3)' }));
  expect(search()).toHaveValue('東京');
  expect(cards()).toEqual(['b']);
  await user.clear(search());
  await user.type(search(), ' ＯＳＡＫＡ ');
  expect(cards()).toEqual(['c']);
  await user.type(search(), 'no match');
  expect(screen.getByText(/noMatchingTrips/)).toBeVisible();
  expect(cards()).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'resetTripView' }));
  expect(cards()).toEqual(['c', 'b', 'd']);
  expect(client.getQueryData(tripKeys.list)).toEqual([undated, latest, first, rows[3]]);
  expect(h.read).not.toHaveBeenCalled();
});
