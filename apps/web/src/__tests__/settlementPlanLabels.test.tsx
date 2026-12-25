import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SettlementBalances from '@/components/settlement/SettlementBalances';
import SettlementPlan from '@/components/settlement/SettlementPlan';

afterEach(cleanup);

const transactions = [
  { from: 'Amy', to: 'Ben', fromId: 'amy', toId: 'ben', amount: 1000 },
  { from: 'Ben', to: 'Amy', fromId: 'ben', toId: 'amy', amount: 500 },
  { from: 'Cat', to: 'Ben', fromId: 'cat', toId: 'ben', amount: 300 },
];

it('labels the settle button by the viewer role in each transfer', () => {
  render(
    <SettlementPlan
      transactions={transactions}
      exchangeRates={{}}
      loadingRates={false}
      onMarkPaid={vi.fn()}
      currentUserId="amy"
    />
  );

  const buttons = screen.getAllByRole('button', { name: /^(iPaid|confirmReceived|markPaid)$/ });
  expect(buttons.map((b) => b.textContent)).toEqual(['iPaid', 'confirmReceived', 'markPaid']);
});

it('distinguishes the viewer, reminder recipient and payment direction by ID for identical names', () => {
  const onMarkPaid = vi.fn();
  render(
    <SettlementPlan
      transactions={[{ from: 'SAME', to: 'SAME', fromId: 'amy', toId: 'ben', amount: 66 }]}
      exchangeRates={{}}
      loadingRates={false}
      onMarkPaid={onMarkPaid}
      onRemind={vi.fn()}
      currentUserId="amy"
    />
  );
  expect(screen.getAllByText('(you)')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'remind' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'iPaid' }));
  expect(onMarkPaid).toHaveBeenCalledWith(
    expect.objectContaining({ fromId: 'amy', toId: 'ben', amount: 66 })
  );
});

it('only offers email reminders to the recipient of a payable transfer with a real payer', () => {
  const remind = vi.fn();
  render(
    <SettlementPlan
      transactions={[...transactions, { from: 'Public', to: 'Ben', amount: 20 }]}
      onMarkPaid={vi.fn()}
      onRemind={remind}
      currentUserId="ben"
      virtualMemberIds={new Set(['cat'])}
    />
  );
  expect(screen.getAllByText('virtualReminderUnavailable')).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'confirmReceived' })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'markPaid' })).toBeNull();
  expect(remind).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'remind' }));
  expect(remind).toHaveBeenCalledExactlyOnceWith(transactions[0]);
});

it('uses the exact suggestion for each payee of a debt and exposes no write action to a viewer', () => {
  const onRecord = vi.fn();
  const balances = [{ userId: 'a', username: 'Alex', totalPaid: 0, totalOwed: 100, balance: -100 }];
  const suggestions = [
    { from: 'Alex', to: 'Jo', fromId: 'a', toId: 'b', amount: 66.67 },
    { from: 'Alex', to: 'Jo', fromId: 'a', toId: 'c', amount: 33.33 },
    { from: 'Alex', to: 'Jo', fromId: 'a', amount: 100 },
    { from: 'Alex', to: 'Jo', fromId: 'z', toId: 'b', amount: 200 },
  ];
  const { rerender } = render(
    <SettlementBalances balances={balances} transactions={suggestions} />
  );
  expect(screen.queryByRole('button')).toBeNull();
  rerender(
    <SettlementBalances balances={balances} transactions={suggestions} onRecord={onRecord} />
  );
  const buttons = screen.getAllByRole('button', { name: 'recordTo' });
  expect(buttons).toHaveLength(2);
  expect(onRecord).not.toHaveBeenCalled();
  fireEvent.click(buttons[1]);
  expect(onRecord).toHaveBeenCalledExactlyOnceWith(suggestions[1]);
});
