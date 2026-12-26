import { act, cleanup, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { TripRefreshIndicator } from '@/components/trips/space/TripRefreshIndicator';
import { QueryStatus } from '@/components/common/QueryStatus';
import { QueryFeedbackGroup } from '@/components/common/QueryFeedback';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';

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
  vi.restoreAllMocks();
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

it('offers one retry for active failures and forgets recovered or unmounted reads', () => {
  const shell = vi.fn();
  const expenses = vi.fn();
  const unrelated = vi.fn();
  const page = (recovered = false) => (
    <StrictMode>
      <QueryFeedbackGroup>
        <QueryStatus query={{ data: {}, isError: !recovered, refetch: shell }} />
        <QueryStatus query={{ data: [], isError: true, refetch: expenses }} />
        {!recovered && (
          <QueryStatus query={{ data: [], isError: true, isFetching: true, refetch: unrelated }} />
        )}
      </QueryFeedbackGroup>
    </StrictMode>
  );
  const view = render(page());
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  screen.getByRole('button', { name: 'retry' }).click();
  expect(shell).toHaveBeenCalledOnce();
  expect(expenses).toHaveBeenCalledOnce();
  view.rerender(page(true));
  screen.getByRole('button', { name: 'retry' }).click();
  expect(shell).toHaveBeenCalledOnce();
  expect(expenses).toHaveBeenCalledTimes(2);
  expect(unrelated).not.toHaveBeenCalled();
  view.rerender(
    <StrictMode>
      <QueryFeedbackGroup>
        <p>next tab</p>
      </QueryFeedbackGroup>
    </StrictMode>
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it('only supplements the offline banner once for missing reads and clears on reconnect', () => {
  const connection = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const missing = { data: undefined, isPaused: true, refetch: vi.fn() };
  render(
    <QueryFeedbackGroup>
      <QueryStatus query={{ data: {}, refetch: vi.fn() }} />
      <QueryStatus query={missing} />
      <section>
        <QueryStatus query={missing} />
      </section>
    </QueryFeedbackGroup>
  );
  expect(screen.getByRole('status')).toHaveTextContent('queryOfflineMissing');
  expect(screen.queryByText('queryOfflineCached')).toBeNull();
  connection.mockReturnValue(true);
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  expect(screen.queryByText('queryOfflineMissing')).toBeNull();
});

it.each(['dialog', 'sheet'])('keeps retry inside a %s independent from the trip', (kind) => {
  const page = vi.fn(),
    modal = vi.fn();
  const problem = <QueryStatus query={{ data: [], isError: true, refetch: modal }} />;
  render(
    <QueryFeedbackGroup>
      <QueryStatus query={{ data: [], isError: true, refetch: page }} />
      {kind === 'dialog' ? (
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Form</DialogTitle>
            {problem}
          </DialogContent>
        </Dialog>
      ) : (
        <Sheet open>
          <SheetContent aria-describedby={undefined}>
            <SheetTitle>Form</SheetTitle>
            {problem}
          </SheetContent>
        </Sheet>
      )}
    </QueryFeedbackGroup>
  );
  within(screen.getByRole('dialog')).getByRole('button', { name: 'retry' }).click();
  expect(modal).toHaveBeenCalledOnce();
  expect(page).not.toHaveBeenCalled();
});
