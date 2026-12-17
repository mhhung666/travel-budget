import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import SettlementPage from '@/app/(app)/trips/[id]/settlement/page';

const reads = vi.hoisted(() => ({
  trip: vi.fn(),
  settlement: vi.fn(),
  membership: vi.fn(),
  recovered: false,
  member: false,
}));

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'test' }) }));
vi.mock('@/components/trips/space/TripSpaceContext', () => ({
  useTripSpaceActions: () => ({ openAddExpense: vi.fn() }),
}));
vi.mock('@/components/trips/DeferredDialogs', () => ({ RecordPaymentDialog: () => null }));
vi.mock('@/components/export', () => ({ ExportMenu: () => null }));
vi.mock('@/hooks/queries', () => {
  function read(refetch: () => void, data: unknown) {
    return { data: reads.recovered ? data : undefined, isError: !reads.recovered, refetch };
  }
  return {
    useTrip: () => read(reads.trip, { name: 'Trip' }),
    useSettlement: () =>
      read(reads.settlement, {
        ledger: { baseCurrency: 'TWD' },
        payments: [],
        balances: [],
        transactions: [],
        totalExpenses: 0,
      }),
    useTripMembership: () => ({
      query: read(reads.membership, true),
      members: [],
      currentUser: null,
      isMember: reads.member && reads.recovered,
    }),
    usePaymentMutations: () => ({ remove: { isPending: false } }),
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([true, false])(
  'one settlement retry also refreshes access before enabling transfers (member=%s)',
  async (member) => {
    reads.member = member;
    reads.recovered = false;
    const user = userEvent.setup();
    const page = render(<SettlementPage />);
    expect(screen.queryByRole('button', { name: 'recordPayment' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(reads.trip).toHaveBeenCalledOnce();
    expect(reads.settlement).toHaveBeenCalledOnce();
    expect(reads.membership).toHaveBeenCalledOnce();
    reads.recovered = true;
    page.rerender(<SettlementPage />);
    expect(screen.queryByRole('button', { name: 'retry' })).toBeNull();
    expect(!!screen.queryByRole('button', { name: 'recordPayment' })).toBe(member);
  }
);
