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
  count: 1,
  spent: 0,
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
        balances: Array.from({ length: reads.count }, (_, i) => ({
          userId: String(i),
          username: 'Member' + i,
          balance: 0,
          totalPaid: reads.spent / reads.count,
          totalOwed: reads.spent / reads.count,
        })),
        transactions: [],
        totalExpenses: reads.spent,
      }),
    useTripMembership: () => ({
      query: read(reads.membership, true),
      members: Array.from({ length: reads.count }, (_, i) => ({ id: String(i) })),
      currentUser: reads.member ? { id: '0' } : null,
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
    reads.count = 2;
    reads.spent = 0;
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

it.each([0, 80])(
  'blocks a solo transfer with %s spent, then permits advances for two members',
  (spent) => {
    reads.count = 1;
    reads.member = true;
    reads.recovered = true;
    reads.spent = spent;
    const page = render(<SettlementPage />);
    const button = () => screen.getByRole('button', { name: 'recordPayment' });
    expect(button()).toBeDisabled();
    expect(screen.queryByText('paymentHistory')).toBeNull();
    expect(screen.queryByText('perPerson')).toBeNull();
    expect(screen.getByText(spent ? 'youNoTransfer' : 'noExpensesTitle')).toBeVisible();
    expect(screen.getByRole('link', { name: 'addMember' })).toHaveAttribute(
      'href',
      '/trips/test/settings#members'
    );
    reads.count = 2;
    page.rerender(<SettlementPage />);
    expect(button()).toBeEnabled();
    expect(screen.queryByText('errorNeedTwoMembers')).toBeNull();
    if (spent) {
      expect(screen.getByText('perPerson')).toBeVisible();
      expect(screen.getByText('noTransfersTitle')).toBeVisible();
    } else expect(screen.getByText('paymentHistoryNoExpenses')).toBeVisible();
  }
);
