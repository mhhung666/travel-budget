import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { TripRefreshIndicator } from '@/components/trips/space/TripRefreshIndicator';
import { QueryStatus } from '@/components/common/QueryStatus';

function Read({ name }: { name: string }) {
  const query = useQuery({
    queryKey: ['trip', 'test', name],
    initialData: [],
    queryFn: () => new Promise<never>(() => {}),
  });
  return <QueryStatus query={query} />;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('shows one delayed refresh status for multiple cached reads', async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TripRefreshIndicator tripId="test" />
      <Read name="shell" />
      <Read name="itinerary" />
      <Read name="checklists" />
    </QueryClientProvider>
  );
  const refreshing = () => screen.queryAllByRole('status', { name: 'queryRefreshing' });
  expect(refreshing()).toHaveLength(0);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(610);
  });
  expect(refreshing()).toHaveLength(1);
  expect(screen.queryByText('queryRefreshing')).toBeNull();
  await act(async () => {
    await client.cancelQueries();
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(refreshing()).toHaveLength(0);
  client.clear();
});

it('keeps refresh failures and retry available after silent background reads', () => {
  const refetch = vi.fn();
  render(<QueryStatus query={{ data: [], isError: true, refetch }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('queryRefreshFailed');
  screen.getByRole('button', { name: 'retry' }).click();
  expect(refetch).toHaveBeenCalledOnce();
});
