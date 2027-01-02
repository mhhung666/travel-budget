import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PrivateScopeContext } from '@/components/providers/PrivateScope';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatCurrency } from '@/constants/currencies';
import { computeSplits, reconstructOriginalShares } from '@/lib/expenseSplit';
import type { Expense, Member } from '@/types';

// 帶參數的翻譯要把金額渲染出來，才驗得到畫面上的數字。
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}(${Object.values(params).join('|')})` : key,
  useLocale: () => 'zh',
}));
const sharedTrips = vi.hoisted(() => vi.fn());
vi.mock('@/actions', () => ({ getSharedFriendTrips: sharedTrips }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/trips/detail/ReceiptAttachments', () => ({
  ReceiptUploader: () => null,
  ReceiptThumb: () => null,
}));

import ExpenseFormSheet from '@/components/trips/detail/expense-form/ExpenseFormSheet';
import SettlementPlan from '@/components/settlement/SettlementPlan';

const member = (id: string, name: string) =>
  ({ id, username: id, display_name: name, joined_at: '2026-01-01', role: 'member' }) as Member;
const two = [member('amy', 'Amy'), member('ben', 'Ben')];
const three = [...two, member('cat', 'Cat')];

const everyone = (members: Member[]) =>
  members.map((m) => ({ id: m.id, selected: true, value: '' }));
const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('amount formatting keeps cents', () => {
  it('drops trailing zeros and never pads integers', () => {
    expect(formatCurrency(123, 'TWD')).toBe('NT$123');
    expect(formatCurrency(61.5, 'TWD')).toBe('NT$61.5');
    expect(formatCurrency(33.34, 'TWD')).toBe('NT$33.34');
    expect(formatCurrency(333.5, 'JPY')).toBe('¥333.5');
  });
});

describe('split allocation', () => {
  it('splits 123 between two as 61.5 each', () => {
    const split = computeSplits('equal', everyone(two), 123, 1);
    expect(Object.values(split.twd)).toEqual([61.5, 61.5]);
    expect(split.allocatedTWD).toBe(123);
  });

  it('gives the 100 / 3 remainder to the first member and sums to the total', () => {
    const split = computeSplits('equal', everyone(three), 100, 1);
    expect(three.map((m) => split.twd[m.id])).toEqual([33.34, 33.33, 33.33]);
    expect(sum(Object.values(split.twd))).toBe(100);
  });

  it('keeps JPY share decimals instead of hiding them', () => {
    const split = computeSplits('equal', everyone(three), 1000, 0.2);
    expect(three.map((m) => split.original[m.id])).toEqual([333.34, 333.33, 333.33]);
    expect(three.map((m) => formatCurrency(split.original[m.id], 'JPY'))).toEqual([
      '¥333.34',
      '¥333.33',
      '¥333.33',
    ]);
    expect(sum(Object.values(split.twd))).toBe(200);
  });

  it('keeps a stored remainder on the same member when reopened', () => {
    const { shares, equal } = reconstructOriginalShares(100, [33.33, 33.34, 33.33]);
    expect(shares).toEqual([33.33, 33.34, 33.33]);
    expect(equal).toBe(false);
  });
});

function renderForm(props: Partial<Parameters<typeof ExpenseFormSheet>[0]>, client?: QueryClient) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ json: async () => ({ success: true, rates: {} }) })
  );
  const form = (
    <ExpenseFormSheet
      mode="add"
      tripId={`trip-${Math.random()}`}
      open
      onClose={vi.fn()}
      onSubmit={vi.fn()}
      members={two}
      currentUser={{ id: 'amy' }}
      {...props}
    />
  );
  return render(
    client ? (
      <PrivateScopeContext.Provider value="user:amy">
        <QueryClientProvider client={client}>{form}</QueryClientProvider>
      </PrivateScopeContext.Provider>
    ) : (
      form
    )
  );
}

// 付款人選單也列出成員名，改由分帳列的 checkbox label 找到該列。
const shareOf = (name: string) =>
  within(screen.getByLabelText(name).closest('div.rounded-lg') as HTMLElement).getByText(/^NT\$/)
    .textContent;

async function openSplit(user: ReturnType<typeof userEvent.setup>) {
  const toggle = screen.getByRole('button', { name: /form\.splitWith/ });
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
}

describe('expense form split display', () => {
  it('explains the original-currency difference once, including on a collapsed split or forced submit', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm({ onSubmit });
    const amount = screen.getByLabelText('amount');
    await user.type(amount, '100');
    await openSplit(user);
    await user.click(screen.getByText('split.amount'));
    const save = screen.getByRole('button', { name: 'add' });
    await user.type(screen.getByLabelText('Amy · TWD'), '50');
    const ben = screen.getByLabelText('Ben · TWD');
    expect(save).toBeEnabled();
    fireEvent.change(ben, { target: { value: '50.02' } });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('error.splitExceedsTotal(NT$0.02)');
    fireEvent.change(ben, { target: { value: '49.98' } });
    await user.click(screen.getByRole('button', { name: /form\.splitWith/ }));
    fireEvent.submit(amount.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('error.splitNotFullyAllocated(NT$0.02)')).toBeVisible();
    expect(save).toBeDisabled();
    await openSplit(user);
    await user.clear(screen.getByLabelText('Ben · TWD'));
    expect(save).toBeEnabled();
    expect(shareOf('Ben')).toEqual('NT$50');
  });

  it('reports the amount to enter in JPY even when the ledger is in TWD', async () => {
    const user = userEvent.setup();
    renderForm({
      currencySettings: {
        default_currency: 'JPY',
        currencies: [{ code: 'JPY', rate: 0.2 }],
      },
    });
    await user.type(screen.getByLabelText('amount'), '100');
    await openSplit(user);
    await user.click(screen.getByText('split.amount'));
    await user.type(screen.getByLabelText('Amy · JPY'), '50');
    await user.type(screen.getByLabelText('Ben · JPY'), '30');
    expect(screen.getByText('split.allocated(NT$16|NT$20)')).toBeVisible();
    expect(screen.getByText('error.splitNotFullyAllocated(¥20)')).toBeVisible();
  });

  it('shows the actual percentage sum and distinguishes rounding from an unallocated expense', async () => {
    const user = userEvent.setup();
    renderForm({ members: three });
    const amount = screen.getByLabelText('amount');
    await user.type(amount, '100');
    await openSplit(user);
    await user.click(screen.getByText('split.percent'));
    const save = screen.getByRole('button', { name: 'add' });
    for (const name of ['Amy', 'Ben', 'Cat']) {
      const field = screen.getByLabelText(name + ' · %');
      expect(field).toHaveValue(null);
      expect(field).toHaveAttribute('placeholder', 'split.auto');
      fireEvent.change(field, { target: { value: '33.33' } });
    }
    expect(screen.getByText('split.percentAdjusted(99.99)')).toBeVisible();
    expect(shareOf('Amy')).toEqual('NT$33.34');
    expect(save).toBeEnabled();
    fireEvent.change(amount, { target: { value: '1000' } });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('split.percentShort(99.99)');
    fireEvent.change(screen.getByLabelText('Cat · %'), { target: { value: '40' } });
    expect(save).toHaveAccessibleDescription('split.percentExceeds(106.66)');
    await user.click(screen.getByLabelText('Cat'));
    expect(save).toHaveAccessibleDescription('split.percentShort(66.66)');
    await user.clear(screen.getByLabelText('Ben · %'));
    expect(save).toBeEnabled();
    expect(document.getElementById('expense-split-warning')).toBeNull();
  });

  it('blocks zero weights on the smallest expense and treats a blank as one share', async () => {
    const user = userEvent.setup();
    renderForm({});
    await user.type(screen.getByLabelText('amount'), '0.01');
    await openSplit(user);
    await user.click(screen.getByText('split.shares'));
    const save = screen.getByRole('button', { name: 'add' });
    await user.type(screen.getByLabelText('Amy · split.shareUnit'), '0');
    const ben = screen.getByLabelText('Ben · split.shareUnit');
    await user.type(ben, '0');
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('split.zeroShares');
    expect(shareOf('Amy')).toBe('NT$0');
    await user.clear(ben);
    expect(save).toBeEnabled();
    expect(shareOf('Ben')).toBe('NT$0.01');
  });

  it('distinguishes lookalikes by the same stable suffix on each checkbox and keeps IDs as keys', async () => {
    const user = userEvent.setup();
    const members = [member('a-123456', 'Amy'), member('b-654321', 'Ａｍｙ'), member('cat', 'Cat')];
    renderForm({ members, currentUser: { id: members[0].id } });
    await user.type(screen.getByLabelText('amount'), '30');
    await openSplit(user);
    expect(screen.getByLabelText('Amy (123456)')).toHaveAttribute('id', 'split-a-123456');
    expect(screen.getByLabelText('Ａｍｙ (654321)')).toHaveAttribute('id', 'split-b-654321');
    await user.click(screen.getByLabelText('Ａｍｙ (654321)'));
    expect(shareOf('Amy (123456)')).toBe('NT$15');
    expect(shareOf('Cat')).toBe('NT$15');
    expect(members[0].display_name).toBe('Amy');
  });

  it('shows 61.5 per person for 123 / 2 and the exact allocated total', async () => {
    const user = userEvent.setup();
    renderForm({});
    await user.type(screen.getByLabelText('amount'), '123');

    expect(screen.getByText('form.summary.equalSplit(2|NT$61.5)')).toBeInTheDocument();
    await openSplit(user);
    expect([shareOf('Amy'), shareOf('Ben')]).toEqual(['NT$61.5', 'NT$61.5']);
    expect(screen.getByText('split.allocated(NT$123|NT$123)')).toBeInTheDocument();
  });

  it('does not claim a single per-person amount when 100 / 3 has a remainder', async () => {
    const user = userEvent.setup();
    renderForm({ members: three });
    await user.type(screen.getByLabelText('amount'), '100');

    expect(screen.getByText('form.summary.equalSplitUneven(3)')).toBeInTheDocument();
    await openSplit(user);
    expect([shareOf('Amy'), shareOf('Ben'), shareOf('Cat')]).toEqual([
      'NT$33.34',
      'NT$33.33',
      'NT$33.33',
    ]);
    expect(screen.getByText('split.allocated(NT$100|NT$100)')).toBeInTheDocument();
  });

  const rowOrder = () =>
    [...document.querySelectorAll('[data-split-name]')].map((el) => el.textContent);
  it('ranks frequent friends first while keeping the original payer, selected members, residual cent and submitted order', async () => {
    const user = userEvent.setup();
    const client = new QueryClient();
    sharedTrips.mockResolvedValueOnce({
      success: true,
      data: {
        cat: { count: 7, name: 'recent', when: 'latest' },
        ben: { count: 2, name: 'earlier', when: 'latest' },
        other: { count: 30, name: 'unrelated', when: 'latest' },
      },
    });
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const view = renderForm({ members: three, onSubmit }, client);
    await user.type(screen.getByLabelText('amount'), '100');
    await openSplit(user);
    await waitFor(() => expect(rowOrder()).toEqual(['Cat', 'Ben', 'Amy']));
    expect(shareOf('Amy')).toEqual('NT$33.34');
    expect(
      screen
        .getAllByRole('checkbox')
        .filter((el) => el.id.startsWith('split-'))
        .every((el) => el.getAttribute('aria-checked') === 'true')
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        payer_id: 'amy',
        splits: [
          { user_id: 'amy', share_amount: 33.34 },
          { user_id: 'ben', share_amount: 33.33 },
          { user_id: 'cat', share_amount: 33.33 },
        ],
      })
    );
    expect(three.map((member) => member.id)).toEqual(['amy', 'ben', 'cat']);
    view.unmount();
    client.clear();
  });
  it('keeps the roster stable on ties and when a late result follows interaction', async () => {
    const user = userEvent.setup();
    const client = new QueryClient();
    const delayed = Promise.withResolvers<unknown>();
    sharedTrips.mockReturnValueOnce(delayed.promise);
    const view = renderForm({ members: three }, client);
    await openSplit(user);
    await user.click(screen.getByLabelText('Amy'));
    const response = { success: true, data: { cat: { count: 1 }, ben: { count: 1 } } };
    await act(async () => delayed.resolve(response));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(rowOrder()).toEqual(['Amy', 'Ben', 'Cat']);
    expect(screen.getByLabelText('Amy')).not.toBeChecked();
    sharedTrips.mockResolvedValueOnce(response);
    await user.click(screen.getByRole('button', { name: /form\.splitWith/ }));
    await openSplit(user);
    await waitFor(() => expect(rowOrder()).toEqual(['Ben', 'Cat', 'Amy']));
    expect(screen.getByLabelText('Amy')).not.toBeChecked();
    view.unmount();
    client.clear();
  });

  it('shows the saved shares unchanged when editing', async () => {
    const user = userEvent.setup();
    const split = (m: Member, share: number) => ({
      user_id: m.id,
      username: m.username,
      display_name: m.display_name,
      share_amount: share,
    });
    const expense = {
      id: 'e1',
      trip_id: 'trip',
      payer_id: 'amy',
      payer_name: 'Amy',
      amount: 100,
      original_amount: 100,
      currency: 'TWD',
      exchange_rate: 1,
      description: 'Dinner',
      category: 'food',
      date: '2026-09-17',
      created_at: '2026-09-17',
      splits: [split(three[0], 33.33), split(three[1], 33.34), split(three[2], 33.33)],
      attachments: [],
      itinerary_day_ids: [],
      tags: [],
    } satisfies Expense;
    renderForm({ mode: 'edit', expense, members: three });

    await openSplit(user);
    expect([shareOf('Amy'), shareOf('Ben'), shareOf('Cat')]).toEqual([
      'NT$33.33',
      'NT$33.34',
      'NT$33.33',
    ]);
  });
});

describe('settlement plan reference amounts', () => {
  it('keeps repayment suggestions in the ledger unit', async () => {
    render(
      <SettlementPlan
        transactions={[{ from: 'Amy', to: 'Ben', amount: 61.5 }]}
        exchangeRates={{ TWD: 1, JPY: 0.2 }}
        loadingRates={false}
        currencyOptions={['TWD', 'JPY']}
        onMarkPaid={vi.fn()}
      />
    );
    expect(screen.getByText('NT$61.5')).toBeInTheDocument();
    expect(screen.queryByText('JPY')).not.toBeInTheDocument();
    expect(screen.queryByText(/approxAmount/)).not.toBeInTheDocument();
  });
});
