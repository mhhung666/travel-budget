import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { JourneySpotlight, selectSpotlight } from '@/components/trips/JourneySpotlight';
import type { TripWithMembers } from '@/types';

const h = vi.hoisted(() => ({ read: vi.fn(), record: vi.fn() }));
vi.mock('@/actions', () => ({ getItinerary: h.read }));
vi.mock('@/hooks/queries/useTripQueries', () => ({
  useCurrentUser: () => ({ data: { id: 'member' } }),
}));
const now = new Date(2026, 11, 18, 13, 25);
vi.mock('@/components/trips/space/usePersonalBudget', () => ({ usePersonalBudget: () => null }));

const trip = {
  id: 'abc',
  hash_code: 'invite',
  name: 'Tokyo',
  start_date: '2026-12-16',
  end_date: '2026-12-20',
  archived_at: null,
  ledger: { baseCurrency: 'JPY', moneyScale: 2 },
  member_count: 2,
  my_spent: 0,
  my_balance: 0,
} as TripWithMembers;
const content = () => ({
  success: true,
  data: [
    {
      id: 'd3',
      day_number: 3,
      activities: [
        {
          id: 'tower',
          title: 'Sky tower',
          type: 'sightseeing',
          time: '14:00',
          end_time: null,
          attachments: [],
          confirmation_code: 'private',
        },
      ],
    },
  ],
});
function view(online = true, trips = [trip]) {
  const journey = selectSpotlight(trips, now);
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      {journey && (
        <JourneySpotlight
          journey={journey}
          now={now}
          online={online}
          version={1}
          onRecord={h.record}
          onCopyCode={vi.fn()}
        />
      )}
    </QueryClientProvider>
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('only loads the featured itinerary, hides booking codes and preserves activity defaults', async () => {
  h.read.mockResolvedValueOnce(content());
  view(true, [trip, { ...trip, id: 'other' }]);
  await screen.findByText('Sky tower');
  expect(h.read).toHaveBeenCalledTimes(1);
  expect(h.read).toHaveBeenCalledWith('abc');
  expect(screen.queryByText('private')).toBeNull();
  expect(screen.getByRole('button', { name: 'ticket' })).toHaveAttribute('aria-haspopup', 'dialog');
  fireEvent.click(screen.getByText('record'));
  expect(h.record).toHaveBeenCalledWith(trip, {
    category: 'tickets',
    date: '2026-12-18',
    description: 'Sky tower',
    link: { dayId: 'd3', activityId: 'tower' },
  });
});
it('labels the wallet separately when only a later stop has a booking', async () => {
  const result = content();
  const activities = result.data[0].activities;
  activities.unshift({
    ...activities[0],
    id: 'station',
    title: 'Train station',
    time: '13:30',
    confirmation_code: '',
  });
  h.read.mockResolvedValueOnce(result);
  view();
  await screen.findByText('Train station');
  expect(screen.queryByRole('button', { name: 'ticket' })).toBeNull();
  expect(screen.getByRole('button', { name: 'title' })).toHaveAttribute('aria-haspopup', 'dialog');
});
it('does not promote a future or settled trip or fetch its private itinerary', () => {
  view(true, [
    { ...trip, start_date: '2026-12-19' },
    { ...trip, end_date: '2026-12-17' },
    { ...trip, start_date: '2026-11-01', end_date: '2026-11-30', my_balance: 50 },
  ]);
  expect(screen.queryByTestId('journey-pass')).toBeNull();
  expect(h.read).not.toHaveBeenCalled();
});

it('no pass for archived or undated rows, no new private reads when offline', () => {
  view(true, [
    { ...trip, archived_at: '2026-12-17' },
    { ...trip, start_date: null },
  ]);
  expect(screen.queryByTestId('journey-pass')).toBeNull();
  view(false);
  expect(screen.queryByText('record')).toBeNull();
  expect(h.read).not.toHaveBeenCalled();
});
it('a refused read does not present a missed stop as a free day', async () => {
  h.read.mockResolvedValueOnce({ success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' });
  view();
  await vi.waitFor(() => expect(h.read).toHaveBeenCalledOnce());
  expect(screen.queryByText('empty')).toBeNull();
  expect(screen.queryByText('ticket')).toBeNull();
  expect(screen.getByText('unknown')).toBeVisible();
});

it('keeps the full personal balance in the recent return pass without loading an itinerary', () => {
  view(true, [
    {
      ...trip,
      start_date: '2026-12-12',
      end_date: '2026-12-15',
      ledger: { baseCurrency: 'TWD', moneyScale: 2 },
      my_balance: -1415.2,
    },
  ]);
  const balance = screen.getByText(/1,415\.2/);
  expect(balance).toBeVisible();
  expect(screen.getByText('card.pay')).toBeVisible();
  expect(screen.getByRole('link', { name: 'card.viewSettlement' })).toBeVisible();
  expect(h.read).not.toHaveBeenCalled();
});
