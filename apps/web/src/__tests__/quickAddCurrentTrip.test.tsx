import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TripWithMembers } from '@/types';

const mocks = vi.hoisted(() => ({ useTrips: vi.fn(), shell: vi.fn(), space: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn(), getQueryState: mocks.shell }),
}));
vi.mock('@/hooks/queries', () => ({
  useTrips: mocks.useTrips,
  tripKeys: { shell: (id: string) => ['shell', id] },
}));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));
vi.mock('@/components/common/QueryReadDialog', () => ({
  QueryReadDialog: () => <p>unavailable</p>,
}));
vi.mock('@/components/common', () => ({
  ResponsiveFormSheet: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div>
      <h2>{title}</h2>
      {children}
    </div>
  ),
}));
vi.mock('@/hooks/useTripSpace', () => ({
  useTripSpace: (tripId: string) => ({
    trip: {
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      name: `trip:${tripId}`,
      currency_settings: null,
    },
    isLoading: false,
    members: [{ id: 'me' }],
    currentUser: { id: 'me' },
    isMember: true,
    shellQuery: { isFetching: false, isError: false },
    formQuery: {},
    formReady: true,
    itineraryDays: [],
    existingTags: [],
    handleAddExpense: vi.fn(),
    ...mocks.space(),
  }),
}));
vi.mock('@/components/trips/DeferredDialogs', () => ({
  CreateTripDialog: ({
    open,
    onSuccess,
  }: {
    open: boolean;
    onSuccess: (trip: { id: string }) => void;
  }) =>
    open ? <button onClick={() => onSuccess({ id: 'new-trip' })}>finish creation</button> : null,
  ExpenseFormSheet: ({
    tripName,
    tripId,
    currentUser,
    preparation,
    members,
    onSwitchTrip,
  }: {
    tripName: string;
    tripId: string;
    currentUser: { id: string } | null;
    preparation?: unknown;
    members: unknown[];
    onSwitchTrip?: () => void;
  }) => (
    <>
      <p data-anonymous={!!preparation && !currentUser && !members.length}>
        expense-form {tripId} {tripName}
      </p>
      {onSwitchTrip && <button onClick={onSwitchTrip}>switch</button>}
    </>
  ),
}));
import { GlobalQuickAddFlow } from '@/components/layout/GlobalQuickAddFlow';

const trip = (id: string): TripWithMembers =>
  ({
    id,
    hash_code: `hash-${id}`,
    name: id,
    start_date: null,
    end_date: null,
    created_at: '2026-01-01',
    archived_at: null,
  }) as TripWithMembers;

afterEach(cleanup);

it('only takes an unassigned amount when the list paints before the shell', () => {
  mocks.shell.mockReturnValueOnce({ status: 'pending', fetchStatus: 'fetching' });
  mocks.space.mockReturnValueOnce({
    trip: undefined,
    isMember: false,
    shellQuery: { isFetching: true },
    formReady: false,
  });
  mocks.useTrips.mockReturnValue({ isLoading: true, isFetching: true });
  const props = { open: true, preferredTripId: null, currentTripId: 'new', onClose: vi.fn() };
  const view = render(<GlobalQuickAddFlow {...props} />);
  const form = screen.getByText('expense-form new');
  expect(form).toHaveAttribute('data-anonymous', 'true');
  for (const shellQuery of [
    { isError: true, isFetching: false },
    { isPaused: true, isFetching: false },
    { isFetching: true },
  ]) {
    mocks.space.mockReturnValueOnce({
      trip: undefined,
      isMember: false,
      shellQuery,
      formReady: false,
    });
    view.rerender(<GlobalQuickAddFlow {...props} />);
    expect(screen.getByText('expense-form new')).toBe(form);
    expect(form).toHaveAttribute('data-anonymous', 'true');
  }
  view.rerender(<GlobalQuickAddFlow {...props} />);
  expect(screen.getByText('expense-form new trip:new')).toBe(form);
  expect(form).toHaveAttribute('data-anonymous', 'false');
});

it.each([null, { role: null, ledger: { baseCurrency: 'TWD' } }])(
  'blocks entry when an unresolved trip returns a missing or public shell (%o)',
  (result) => {
    mocks.shell.mockReturnValueOnce({ status: 'pending', fetchStatus: 'fetching' });
    mocks.space.mockReturnValueOnce({
      trip: undefined,
      isMember: false,
      shellQuery: { isFetching: true },
      formReady: false,
    });
    mocks.useTrips.mockReturnValue({ isLoading: true, isFetching: true });
    const props = { open: true, preferredTripId: null, currentTripId: 'shared', onClose: vi.fn() };
    const view = render(<GlobalQuickAddFlow {...props} />);
    expect(screen.getByText('expense-form shared')).toHaveAttribute('data-anonymous', 'true');
    mocks.space.mockReturnValueOnce({ trip: result, isMember: false, formReady: false });
    view.rerender(<GlobalQuickAddFlow {...props} />);
    expect(screen.getByText('unavailable')).toBeVisible();
    expect(screen.queryByText(/expense-form/)).toBeNull();
  }
);

it('keeps an active member ledger editable while the list loads or fails', () => {
  mocks.shell.mockReturnValueOnce({ status: 'success', data: { role: 'member' } });
  mocks.useTrips.mockReturnValue({ isLoading: true, isFetching: true });
  const props = { open: true, preferredTripId: null, currentTripId: 'new', onClose: vi.fn() };
  const view = render(<GlobalQuickAddFlow {...props} />);
  const form = screen.getByText('expense-form new trip:new');
  mocks.useTrips.mockReturnValue({ isError: true, data: [trip('old')] });
  view.rerender(<GlobalQuickAddFlow {...props} />);
  expect(screen.getByText('expense-form new trip:new')).toBe(form);
  expect(mocks.shell).toHaveBeenCalledWith(['shell', 'new']);
});

it.each([
  { status: 'success', data: { role: null } },
  { status: 'error', data: { role: 'admin' } },
])('does not shortcut a public or failed shell ($status)', (state) => {
  mocks.shell.mockReturnValueOnce(state);
  mocks.useTrips.mockReturnValue({ isLoading: true, isFetching: true });
  render(
    <GlobalQuickAddFlow open preferredTripId={null} currentTripId="shared" onClose={vi.fn()} />
  );
  expect(screen.queryByText(/expense-form/)).not.toBeInTheDocument();
});

it('opens the form for the trip being viewed as the first screen', () => {
  mocks.useTrips.mockReturnValue({ data: [trip('penghu'), trip('tokyo')], isLoading: false });
  render(
    <GlobalQuickAddFlow
      open
      preferredTripId="tokyo"
      currentTripId="hash-penghu"
      onClose={vi.fn()}
    />
  );
  expect(screen.getByText('expense-form hash-penghu trip:hash-penghu')).toBeInTheDocument();
  expect(screen.queryByText('pickTrip')).not.toBeInTheDocument();
});

it.each([{ data: [] }, { data: [trip('old')] }])(
  'waits for the new trip instead of opening creation or a different ledger ($data)',
  ({ data }) => {
    mocks.useTrips.mockReturnValue({ data, isFetching: true });
    const props = { open: true, preferredTripId: null, currentTripId: 'new', onClose: vi.fn() };
    const view = render(<GlobalQuickAddFlow {...props} />);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('noTripsTitle')).not.toBeInTheDocument();
    expect(screen.queryByText(/expense-form/)).not.toBeInTheDocument();
    mocks.useTrips.mockReturnValue({ data: [...data, trip('new')], isFetching: false });
    view.rerender(<GlobalQuickAddFlow {...props} />);
    expect(screen.getByText('expense-form new trip:new')).toBeInTheDocument();
  }
);

it('lets a restored current trip open offline while its list refresh is paused', () => {
  mocks.useTrips.mockReturnValue({ data: [trip('tokyo')], isPaused: true });
  render(
    <GlobalQuickAddFlow open preferredTripId={null} currentTripId="tokyo" onClose={vi.fn()} />
  );
  expect(screen.getByText('expense-form tokyo trip:tokyo')).toBeInTheDocument();
});

it('uses the active ID for optimistic updates even when reselected, but the hash for other trips', () => {
  mocks.useTrips.mockReturnValue({ data: [trip('penghu'), trip('tokyo')] });
  render(
    <GlobalQuickAddFlow open preferredTripId={null} currentTripId="tokyo" onClose={vi.fn()} />
  );
  expect(screen.getByText('expense-form tokyo trip:tokyo')).toBeInTheDocument();
  fireEvent.click(screen.getByText('switch'));
  fireEvent.click(screen.getByText('tokyo'));
  expect(screen.getByText('expense-form tokyo trip:tokyo')).toBeInTheDocument();
  fireEvent.click(screen.getByText('switch'));
  fireEvent.click(screen.getByText('penghu'));
  expect(screen.getByText('expense-form hash-penghu trip:hash-penghu')).toBeInTheDocument();
});

it('still asks which trip outside a trip', () => {
  mocks.useTrips.mockReturnValue({ data: [trip('penghu'), trip('tokyo')], isLoading: false });
  render(<GlobalQuickAddFlow open preferredTripId={null} onClose={vi.fn()} />);
  expect(screen.getByText('pickTrip')).toBeInTheDocument();
  expect(screen.queryByText(/expense-form/)).not.toBeInTheDocument();
});

it('continues into the expense form with only the committed trip ID', () => {
  mocks.useTrips.mockReturnValue({ data: [], isLoading: false });
  render(<GlobalQuickAddFlow open preferredTripId={null} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'createTrip' }));
  fireEvent.click(screen.getByRole('button', { name: 'finish creation' }));
  expect(screen.getByText('expense-form new-trip trip:new-trip')).toBeInTheDocument();
});
