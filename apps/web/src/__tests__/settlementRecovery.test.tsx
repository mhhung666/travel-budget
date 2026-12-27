import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import Loading from '@/app/(app)/loading';
import SettlementPage from '@/app/(app)/trips/[id]/settlement/page';

const reads = vi.hoisted(() => ({
  path: '/trips/test/settlement',
  trip: vi.fn(),
  settlement: vi.fn(),
  membership: vi.fn(),
  recovered: false,
  member: false,
  count: 1,
  newMember: false,
  fetching: false,
  spent: 0,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'test' }),
  usePathname: () => reads.path,
}));
vi.mock('@/components/trips/space/TripSpaceContext', () => ({
  useTripSpaceActions: () => ({ openAddExpense: vi.fn() }),
}));
vi.mock('@/components/trips/DeferredDialogs', () => ({ RecordPaymentDialog: () => null }));
vi.mock('@/components/export', () => ({ ExportMenu: () => null }));
vi.mock('@/hooks/queries', () => {
  function read(refetch: () => void, data: unknown) {
    return {
      data: reads.recovered ? data : undefined,
      isError: !reads.recovered,
      isFetching: reads.fetching,
      refetch,
    };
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
      members: Array.from({ length: reads.count }, (_, i) => ({
        id: reads.newMember && i === 1 ? 'new' : String(i),
      })),
      currentUser: reads.member ? { id: '0' } : null,
      isMember: reads.member && reads.recovered,
    }),
    usePaymentMutations: () => ({ remove: { isPending: false } }),
  };
});
afterEach(() => {
  cleanup();
  reads.newMember = false;
  reads.fetching = false;
  vi.clearAllMocks();
});

it('streams the matching immediate layout for itinerary, settlement and expenses', () => {
  reads.path = '/trips/test/settlement';
  const view = render(<Loading />);
  const settlement = screen.getByRole('status');
  expect(settlement).toHaveAttribute('data-immediate', 'true');
  expect(settlement).toHaveClass('max-w-6xl');
  reads.path = '/trips/test/expenses/';
  view.rerender(<Loading />);
  const expenses = screen.getByRole('status');
  expect(expenses).toHaveAttribute('data-immediate', 'true');
  expect(expenses).toHaveClass('max-w-3xl');
  for (const path of ['/trips/test', '/trips/test/']) {
    reads.path = path;
    view.rerender(<Loading />);
    const itinerary = screen.getByRole('status');
    expect(itinerary).toHaveAttribute('data-immediate', 'true');
    expect(itinerary).toHaveClass('max-w-4xl');
  }
  reads.path = '/trips/test/stats';
  view.rerender(<Loading />);
  expect(screen.getByRole('status')).not.toHaveAttribute('data-immediate');
  reads.path = '/trips/test/settlement';
});

it('shows the settlement layout immediately on a cold read and keeps matching cached balances during a refresh', () => {
  reads.count = 2;
  reads.spent = 80;
  reads.member = reads.fetching = true;
  reads.recovered = false;
  const page = render(<SettlementPage />);
  const status = screen.getByRole('status', { name: 'loading' });
  expect(status).toHaveAttribute('data-immediate', 'true');
  expect(status.querySelector('[aria-hidden]')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'recordPayment' })).toBeNull();
  reads.recovered = true;
  page.rerender(<SettlementPage />);
  expect(status).not.toBeInTheDocument();
  expect(screen.getByText('perPerson')).toBeVisible();
});

it('never offers stale transfer targets or a second invitation during a roster change', () => {
  reads.count = 2;
  reads.spent = 80;
  reads.member = reads.recovered = true;
  reads.newMember = reads.fetching = true;
  const page = render(<SettlementPage />);
  expect(screen.getByRole('status', { name: 'loading' })).toBeInTheDocument();
  expect(screen.queryByText('errorNeedTwoMembers')).toBeNull();
  reads.fetching = false;
  page.rerender(<SettlementPage />);
  expect(screen.queryByRole('button', { name: 'recordPayment' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'addMember' })).toBeNull();
  reads.newMember = false;
  page.rerender(<SettlementPage />);
  expect(screen.getByRole('button', { name: 'recordPayment' })).toBeEnabled();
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
