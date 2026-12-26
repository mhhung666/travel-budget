import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TripWithMembers } from '@/types';

const mocks = vi.hoisted(() => ({ useTrips: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/hooks/queries', () => ({ useTrips: mocks.useTrips, tripKeys: {} }));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));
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
    isMembershipLoading: false,
    formQuery: {},
    formReady: true,
    itineraryDays: [],
    existingTags: [],
    handleAddExpense: vi.fn(),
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
    onSwitchTrip,
  }: {
    tripName: string;
    tripId: string;
    onSwitchTrip?: () => void;
  }) => (
    <>
      <p>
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
