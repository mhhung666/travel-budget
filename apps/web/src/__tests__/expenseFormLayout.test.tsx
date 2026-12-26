import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExpenseFormSheet from '@/components/trips/detail/expense-form/ExpenseFormSheet';
import type { Member } from '@/types';
import { buildOptimisticExpense } from '@/lib/optimisticExpense';

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));
const notify = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: notify }) }));
vi.mock('@/components/trips/detail/ReceiptAttachments', () => ({
  ReceiptUploader: () => <div data-testid="receipt-uploader" />,
}));

const members = [
  { id: 'me', username: 'amy', display_name: 'Amy', joined_at: '2026-01-01', role: 'admin' },
  { id: 'ben', username: 'ben', display_name: 'Ben', joined_at: '2026-01-01', role: 'member' },
] as Member[];

beforeEach(() => {
  localStorage.clear();
  notify.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderForm(props: Partial<Parameters<typeof ExpenseFormSheet>[0]> = {}) {
  // Radix Checkbox（分帳成員列）量測尺寸需要 ResizeObserver，jsdom 沒有。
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
    vi.fn().mockImplementation(async () =>
      Response.json({
        success: true,
        rates: { TWD: 1, USD: 1 / 0.03123, JPY: 0.2156789012345 },
        dates: { USD: '2026-10-21', JPY: '2026-10-21' },
        provider: 'Frankfurter',
      })
    )
  );
  return render(
    <ExpenseFormSheet
      mode="add"
      tripId="trip"
      open
      onClose={vi.fn()}
      onSubmit={vi.fn()}
      members={members}
      currentUser={{ id: 'me' }}
      {...props}
    />
  );
}

it('keeps the live amount, calculation and focus through a slow roster, failure and retry', async () => {
  const user = userEvent.setup();
  const props = {
    mode: 'add' as const,
    tripId: 'trip',
    open: true,
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    members: [],
    currentUser: { id: 'me' },
  };
  const query = { data: undefined, isFetching: true, refetch: vi.fn() };
  const view = renderForm({ ...props, preparation: query });
  const amount = screen.getByLabelText('amount');
  expect(amount).toHaveFocus();
  await user.type(amount, '10+20');
  await user.type(screen.getByLabelText('form.description'), 'Station');
  await user.click(screen.getByRole('button', { name: 'category.tickets' }));
  expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
  fireEvent.submit(amount.closest('form')!);
  expect(props.onSubmit).not.toHaveBeenCalled();
  view.rerender(
    <ExpenseFormSheet {...props} preparation={{ ...query, isError: true, isFetching: false }} />
  );
  await user.click(screen.getByRole('button', { name: 'retry' }));
  expect(query.refetch).toHaveBeenCalledOnce();
  expect(localStorage.length).toBe(0);
  expect(amount).toHaveFocus();
  view.rerender(<ExpenseFormSheet {...props} preparation={{ ...query, isError: true }} />);
  expect(screen.getByText('form.loadingSplit')).toBeVisible();
  view.rerender(<ExpenseFormSheet {...props} members={members} />);
  expect(screen.getByLabelText('amount')).toBe(amount);
  expect(amount).toHaveFocus();
  expect(amount).toHaveValue('10+20');
  expect(screen.getByLabelText('form.description')).toHaveValue('Station');
  expect(screen.getByRole('button', { name: 'category.tickets' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(props.onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      original_amount: '30',
      description: 'Station',
      category: 'tickets',
      payer_id: 'me',
      splits: [
        { user_id: 'me', share_amount: 15 },
        { user_id: 'ben', share_amount: 15 },
      ],
    })
  );
});

it('leaves an existing scoped draft untouched on early cancellation, and restores the rest after editing its amount', async () => {
  const user = userEvent.setup();
  const props = {
    mode: 'add' as const,
    tripId: 'trip',
    open: true,
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    members,
    currentUser: { id: 'me' },
  };
  const first = renderForm(props);
  await user.type(screen.getByLabelText('amount'), '24');
  await user.type(screen.getByLabelText('form.description'), 'Hotel');
  await user.click(screen.getByRole('button', { name: 'cancel' }));
  first.unmount();
  const preparing = {
    ...props,
    members: [],
    preparation: { data: undefined, isFetching: true, refetch: vi.fn() },
  };
  const second = renderForm(preparing);
  expect(screen.getByLabelText('amount')).toHaveValue('24');
  await user.keyboard('{Escape}');
  second.unmount();
  const third = renderForm(preparing);
  const amount = screen.getByLabelText('amount');
  expect(amount).toHaveValue('24');
  await user.type(amount, '0');
  await act(async () => {
    third.rerender(<ExpenseFormSheet {...props} />);
  });
  expect(amount).toHaveValue('240');
  expect(screen.getByLabelText('form.description')).toHaveValue('Hotel');
  await user.click(screen.getByRole('button', { name: 'cancel' }));
  third.unmount();
  const fourth = renderForm(preparing);
  const description = screen.getByLabelText('form.description');
  expect(description).toHaveValue('Hotel');
  await user.clear(description);
  fourth.rerender(<ExpenseFormSheet {...props} />);
  expect(description).toHaveValue('');
  expect(screen.getByLabelText('amount')).toHaveValue('240');
});

it('calculates the full expression and shows only the signed-in share against the budget', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  renderForm({ personalBudget: { total: 30, spent: 20 }, onSubmit });
  const amount = screen.getByLabelText('amount');
  const submit = screen.getByRole('button', { name: 'add' });
  await user.type(screen.getByLabelText('form.description'), 'Lunch');
  await user.type(amount, '10');
  await user.click(screen.getByRole('button', { name: 'plus' }));
  expect(amount).toHaveValue('10+');
  expect(submit).toBeDisabled();
  expect(screen.queryByText('remaining')).toBeNull();
  fireEvent.change(amount, { target: { value: '10+5*2' } });
  expect(screen.getByText('= 20 TWD')).toBeVisible();
  expect(screen.getByText('remaining')).toBeVisible();
  fireEvent.change(amount, { target: { value: '10+5/0' } });
  expect(submit).toBeDisabled();
  expect(screen.queryByText('remaining')).toBeNull();
  fireEvent.change(amount, { target: { value: '10+5*2+0.01' } });
  expect(screen.getByText('over')).toBeVisible();
  await user.click(submit);
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    original_amount: '20.01',
    splits: [
      { user_id: 'me', share_amount: 10.01 },
      { user_id: 'ben', share_amount: 10 },
    ],
  });
});

it('pins a localized preset for one account without applying it to the draft', async () => {
  const user = userEvent.setup();
  const view = renderForm();
  await user.click(screen.getByText('form.quick.more'));
  await user.click(screen.getByRole('button', { name: 'manage' }));
  await user.click(screen.getByRole('button', { name: 'form.quick.flight' }));
  expect(screen.getByLabelText('form.description')).toHaveValue('');
  expect(localStorage.getItem('entry-shortcuts:v1:me')).toBe('flight');
  view.unmount();
  const mine = renderForm();
  expect(document.querySelector('.expense-shortcuts button')).toHaveTextContent(
    'form.quick.flight'
  );
  mine.unmount();
  await act(async () => {
    renderForm({ currentUser: { id: 'ben' } });
  });
  expect(document.querySelector('.expense-shortcuts button')).toHaveTextContent(
    'form.quick.breakfast'
  );
});

it('summarizes the payer, date and split before expanding their controls together', async () => {
  const user = userEvent.setup();
  renderForm({ tripName: 'Chengdu' });

  expect(screen.queryByLabelText('form.payer')).toBeNull();
  expect(screen.queryByLabelText('form.date')).toBeNull();
  expect(screen.getByText('form.recordingTo')).toHaveClass('truncate');
  expect(screen.getByText('form.recordingTo')).toHaveAttribute('title', 'Chengdu');
  expect(screen.queryByText('form.tags')).not.toBeInTheDocument();

  const splitToggle = screen.getByRole('button', { name: /form\.splitWith/ });
  expect(splitToggle).toHaveAttribute('aria-expanded', 'false');
  expect(splitToggle).toHaveTextContent(/Amy.*\d{4}-\d\d-\d\d/);
  expect(splitToggle).toHaveTextContent('form.summary.equalSplit');
  await user.click(splitToggle);
  expect(splitToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByLabelText('form.payer')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('form.date'), { target: { value: '2027-02-22' } });
  expect(screen.getByText('split.equal')).toBeInTheDocument();
  await user.click(splitToggle);
  expect(splitToggle).toHaveTextContent('2027-02-22');
  expect(screen.queryByText('form.tags')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  expect(screen.getByText('form.tags')).toBeInTheDocument();
});

it('accepts an amount alone with the localized category and the displayed split', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({ onSubmit });
  expect(screen.getByLabelText('amount')).toHaveFocus();
  expect(screen.getByLabelText('form.description')).not.toBeRequired();
  const add = screen.getByRole('button', { name: 'add' });
  const another = screen.getByRole('button', { name: 'form.quick.saveAnother' });
  for (const button of [add, another]) {
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('error.amountRequired');
  }
  await user.type(screen.getByLabelText('amount'), '210');
  for (const button of [add, another]) {
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('aria-describedby');
  }
  await user.click(screen.getByRole('button', { name: 'category.food' }));
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      original_amount: '210',
      description: 'category.food',
      category: 'food',
      payer_id: 'me',
      splits: [
        { user_id: 'me', share_amount: 105 },
        { user_id: 'ben', share_amount: 105 },
      ],
    })
  );
});

it.each([
  ['saved', 'savedExpense', 'success'],
  ['refreshFailed', 'expenseRefreshFailed', 'destructive'],
  ['rejected', 'expenseNeedsReview', 'destructive'],
] as const)(
  'announces an online %s only once after settlement',
  async (outcome, title, variant) => {
    const user = userEvent.setup();
    let resolve!: (result: typeof outcome) => void;
    const settled = new Promise<typeof outcome>((done) => {
      resolve = done;
    });
    const onClose = vi.fn();
    renderForm({ onClose, onSubmit: async () => ({ wasOffline: false, settled }) });
    await user.type(screen.getByLabelText('amount'), '10');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(notify).not.toHaveBeenCalled();
    resolve(outcome);
    await settled;
    expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title, variant }));
  }
);

it('identifies the selected category without relying on the icon or color', async () => {
  const user = userEvent.setup();
  renderForm();
  const food = screen.getByRole('button', { name: 'category.food' });
  const tickets = screen.getByRole('button', { name: 'category.tickets' });
  const choices = screen.getAllByRole('button', { name: /^category\./ });
  expect(choices).toHaveLength(7);
  expect(
    choices.map((choice) =>
      choice.querySelector('svg[aria-hidden=true]')?.getAttribute('data-travel-icon')
    )
  ).toEqual([
    'accommodation',
    'transportation',
    'food',
    'shopping',
    'entertainment',
    'tickets',
    'other',
  ]);
  expect(choices.filter((c) => c.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
  await user.click(food);
  expect(food).toHaveAttribute('aria-pressed', 'true');
  expect(tickets).toHaveAttribute('aria-pressed', 'false');
  await user.click(tickets);
  expect(food).toHaveAttribute('aria-pressed', 'false');
  expect(tickets).toHaveAttribute('aria-pressed', 'true');
});

it('offers trip switching only when the caller provides it', async () => {
  const user = userEvent.setup();
  const onSwitchTrip = vi.fn();
  const view = renderForm({ tripName: 'Chengdu' });
  expect(screen.queryByRole('button', { name: /form\.switchTrip/ })).not.toBeInTheDocument();

  view.unmount();
  renderForm({ tripName: 'Chengdu', onSwitchTrip });
  await user.click(screen.getByRole('button', { name: /form\.switchTrip/ }));
  expect(onSwitchTrip).toHaveBeenCalledTimes(1);
});

it('explains that the draft stays with this trip once the form has content', async () => {
  const user = userEvent.setup();
  renderForm({ tripId: `trip-${Math.random()}`, tripName: 'Penghu', onSwitchTrip: vi.fn() });
  expect(screen.queryByText('form.switchTripDraftHint')).not.toBeInTheDocument();

  await user.type(screen.getByLabelText('amount'), '120');
  expect(screen.getByText('form.switchTripDraftHint')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /form\.switchTrip/ })).toHaveAttribute(
    'aria-describedby',
    'switch-trip-draft-hint'
  );
});

const preciseRates = [
  // Equal splitting allocates original cents first (50.01 / 50), then converts.
  { base: 'TWD', currency: 'USD', rate: String(1 / 0.03123), shares: [1601.35, 1601.02] },
  { base: 'USD', currency: 'JPY', rate: '0.123456789', shares: [6.18, 6.17] },
  { base: 'JPY', currency: 'USD', rate: '1.23456789e-7', shares: [0, 0] },
];

it.each(preciseRates.flatMap((c) => [true, false].map((expanded) => ({ ...c, expanded }))))(
  'submits $base / $currency at full rate $rate with advanced fields expanded=$expanded',
  async ({ base, currency, rate, shares, expanded }) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm({
      baseCurrency: base,
      currencySettings: {
        default_currency: currency,
        currencies: [{ code: currency, rate: Number(rate) }],
      },
      onSubmit,
    });
    await user.type(screen.getByLabelText('amount'), '100.01');
    await user.type(screen.getByLabelText('form.description'), 'Precise quote');
    if (expanded) {
      await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
      const input = screen.getByLabelText('form.exchangeRate') as HTMLInputElement;
      expect(input.value).toBe(rate);
      expect(input.validity.stepMismatch).toBe(false);
      expect(input.checkValidity()).toBe(true);
    }
    // Click the real external submit button: fireEvent.submit would skip native validation.
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        base_currency: base,
        currency,
        exchange_rate: rate,
        original_amount: '100.01',
        splits: shares.map((share_amount, i) => ({ user_id: members[i].id, share_amount })),
      })
    );
  }
);

it('prefills and refreshes a non-TWD cross-rate without truncating the submitted quote', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({
    baseCurrency: 'USD',
    currencySettings: { default_currency: 'JPY', currencies: [{ code: 'JPY', rate: null }] },
    onSubmit,
  });
  await user.type(screen.getByLabelText('amount'), '100.01');
  await user.type(screen.getByLabelText('form.description'), 'Cross-rate');
  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  const input = screen.getByLabelText('form.exchangeRate') as HTMLInputElement;
  const rate = 0.2156789012345 / (1 / 0.03123);
  await waitFor(() => expect(input.value).toBe(String(rate)));
  fireEvent.change(input, { target: { value: '0.123456789' } });
  await user.click(screen.getByRole('button', { name: 'form.refreshRate' }));
  await waitFor(() => expect(input.value).toBe(String(rate)));
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      exchange_rate: String(rate),
      base_currency: 'USD',
      splits: [
        { user_id: 'me', share_amount: 0.34 },
        { user_id: 'ben', share_amount: 0.33 },
      ],
    })
  );
});

it('restores a manually entered precise rate from the scoped draft and submits it unchanged', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  const props = {
    baseCurrency: 'USD',
    currencySettings: { default_currency: 'JPY', currencies: [{ code: 'JPY', rate: 0.2 }] },
    onSubmit,
  };
  const view = renderForm(props);
  await user.type(screen.getByLabelText('amount'), '100.01');
  await user.type(screen.getByLabelText('form.description'), 'Restored quote');
  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  fireEvent.change(screen.getByLabelText('form.exchangeRate'), {
    target: { value: '0.123456789' },
  });
  await user.click(screen.getByRole('button', { name: 'cancel' }));
  view.unmount();
  renderForm(props);
  expect(screen.getByText('form.draft.restored')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  expect(screen.getByLabelText('form.exchangeRate')).toHaveValue(0.123456789);
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      exchange_rate: '0.123456789',
      splits: [
        { user_id: 'me', share_amount: 6.18 },
        { user_id: 'ben', share_amount: 6.17 },
      ],
    })
  );
});

it.each([true, false])(
  'keeps historical money on a description-only edit, expanded=%s',
  async (expanded) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const expense = buildOptimisticExpense(
      {
        base_currency: 'USD',
        payer_id: 'me',
        original_amount: 100.01,
        currency: 'JPY',
        exchange_rate: 0.123456789,
        description: 'Old description',
        category: 'food',
        date: '2026-10-21',
        splits: [
          { user_id: 'me', share_amount: 8 },
          { user_id: 'ben', share_amount: 4.35 },
        ],
        tags: ['keep'],
      },
      { tripId: 'trip', id: 'expense', members, createdAt: '2026-10-21' }
    );
    renderForm({ mode: 'edit', baseCurrency: 'USD', expense, onSubmit });
    if (!expanded) await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
    await user.type(screen.getByLabelText('form.description'), ' updated');
    await user.click(screen.getByRole('button', { name: 'save' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        preserve_money: true,
        exchange_rate: '0.123456789',
        original_amount: '100.01',
        splits: [
          { user_id: 'me', share_amount: 8 },
          { user_id: 'ben', share_amount: 4.35 },
        ],
        tags: ['keep'],
      })
    );
  }
);

it.each(['0', '-0.123456789', '', 'NaN', 'Infinity', '1e309'])(
  'does not submit invalid foreign rate %j',
  async (rate) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm({
      currencySettings: { default_currency: 'USD', currencies: [{ code: 'USD', rate: 32 }] },
      onSubmit,
    });
    await user.type(screen.getByLabelText('amount'), '100');
    await user.type(screen.getByLabelText('form.description'), 'Invalid quote');
    await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
    fireEvent.change(screen.getByLabelText('form.exchangeRate'), { target: { value: rate } });
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
  }
);

it('shows the ledger cap on the amount field before submit and clears the issue when corrected', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({ onSubmit });
  const amount = screen.getByLabelText('amount');
  const save = screen.getByRole('button', { name: 'add' });
  for (const value of ['1000000000.01', '999999999999', '500000000*3']) {
    fireEvent.change(amount, { target: { value } });
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(amount).toHaveAccessibleDescription('error.ledgerLimit');
    expect(save).toHaveAccessibleDescription('error.ledgerLimit');
    expect(save).toBeDisabled();
    fireEvent.submit(amount.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByText('error.exchangeRateRequired')).toBeNull();
  }
  fireEvent.change(amount, { target: { value: '1.001' } });
  expect(amount).toHaveAccessibleDescription('amountPrecision');
  expect(save).toBeDisabled();
  fireEvent.change(amount, { target: { value: '1000000000' } });
  expect(amount).toHaveAttribute('aria-invalid', 'false');
  expect(screen.queryByText('error.ledgerLimit')).toBeNull();
  expect(save).toBeEnabled();
  await user.click(save);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ original_amount: '1000000000' }));
});

it('uses the converted amount for the cap, allowing a larger original amount', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({
    currencySettings: { default_currency: 'JPY', currencies: [{ code: 'JPY', rate: 0.2 }] },
    onSubmit,
  });
  fireEvent.change(screen.getByLabelText('amount'), { target: { value: '2000000000' } });
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      currency: 'JPY',
      original_amount: '2000000000',
      exchange_rate: '0.2',
    })
  );
});

it('rejects a finite quote whose converted amount exceeds the ledger limit', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({
    currencySettings: {
      default_currency: 'USD',
      currencies: [{ code: 'USD', rate: 10000000.123456789 }],
    },
    onSubmit,
  });
  await user.type(screen.getByLabelText('amount'), '1000');
  await user.type(screen.getByLabelText('form.description'), 'Overflow');
  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
  expect(screen.getByText('error.ledgerLimit')).toBeVisible();
  expect(screen.queryByText('error.exchangeRateRequired')).toBeNull();
});

it('omits built-in AI draft inputs and keeps manual receipt upload in add mode', async () => {
  const user = userEvent.setup();
  renderForm();

  expect(screen.queryByRole('button', { name: /form\.ai/ })).not.toBeInTheDocument();
  expect(screen.queryByTestId('receipt-uploader')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  expect(screen.getByTestId('receipt-uploader')).toBeInTheDocument();
});

it('shows restored receipts and submits them even after collapsing more settings', async () => {
  const scopedKey = 'expense-draft:v1:http://localhost:3000:me:trip:TWD:v2';
  localStorage.setItem(
    scopedKey,
    JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      snapshot: {
        ledger: { baseCurrency: 'TWD', moneyScale: 2 },
        contractVersion: 2,
        form: {
          payer_id: 'me',
          original_amount: '150',
          currency: 'TWD',
          exchange_rate: '1.0',
          description: 'Receipt draft',
          category: 'food',
          date: '2026-10-21',
        },
        splitMode: 'equal',
        splitState: {
          me: { selected: true, value: '' },
          ben: { selected: true, value: '' },
        },
        itineraryDayIds: [],
        tags: [],
        attachments: [
          {
            key: 'receipts/trip/r1.jpg',
            content_type: 'image/jpeg',
            size: 1024,
            uploaded_by: 'me',
            uploaded_at: '2026-10-21T00:00:00.000Z',
          },
        ],
      },
    })
  );

  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({ onSubmit });
  expect(screen.getByText('form.draft.restored')).toBeInTheDocument();
  expect(screen.getByTestId('receipt-uploader')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /form\.moreSettings/ }));
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      original_amount: '150',
      attachments: [expect.objectContaining({ key: 'receipts/trip/r1.jpg' })],
    })
  );
});

it('prefills an activity and restores the original activity and amount even when opened from another day', async () => {
  const user = userEvent.setup();
  const link = { dayId: 'a'.repeat(24), activityId: 'b'.repeat(24) };
  const initialActivity = {
    link,
    description: 'Night train',
    category: 'transportation' as const,
    date: '2028-02-29',
  };
  const itineraryDays = [
    {
      id: link.dayId,
      day_number: 1,
      title: 'Day',
      activities: [{ id: link.activityId, title: initialActivity.description }],
    },
  ] as import('@/types').ItineraryDay[];
  const first = renderForm({ initialActivity, itineraryDays });
  expect(screen.getByRole('button', { name: /form\.splitWith/ })).toHaveTextContent('2028-02-29');
  expect(screen.getByLabelText('form.description')).toHaveValue('Night train');
  await user.type(screen.getByLabelText('amount'), '230');
  await user.click(screen.getByRole('button', { name: 'cancel' }));
  first.unmount();
  const onSubmit = vi.fn();
  renderForm({
    initialActivity: {
      ...initialActivity,
      link: { dayId: 'c'.repeat(24), activityId: 'd'.repeat(24) },
      description: 'Other',
    },
    itineraryDays,
    onSubmit,
  });
  expect(screen.getByText('form.draft.restored')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      itinerary_activity: link,
      itinerary_day_ids: [link.dayId],
      original_amount: '230',
      description: 'Night train',
      category: 'transportation',
    })
  );
});

it('allows a basic split while optional fields load but never drops a pending activity', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  const optionsPreparation = {
    data: undefined,
    isFetching: true,
    refetch: vi.fn(),
    needsDays: true,
  };
  const ordinary = renderForm({ optionsPreparation, onSubmit });
  await user.type(screen.getByLabelText('amount'), '36');
  expect(screen.queryByText('form.loadingSplit')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ original_amount: '36' }));
  ordinary.unmount();
  onSubmit.mockClear();
  const link = { dayId: 'a'.repeat(24), activityId: 'b'.repeat(24) };
  const props = {
    mode: 'add' as const,
    tripId: 'trip',
    open: true,
    members,
    currentUser: { id: 'me' },
    onSubmit,
    onClose: vi.fn(),
    initialActivity: { link, date: null, description: 'Coffee', category: 'food' as const },
  };
  const view = renderForm({ ...props, optionsPreparation });
  await user.type(screen.getByLabelText('amount'), '40');
  expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'detach' })).toBeNull();
  fireEvent.submit(screen.getByLabelText('amount').closest('form')!);
  expect(onSubmit).not.toHaveBeenCalled();
  view.rerender(
    <ExpenseFormSheet
      {...props}
      optionsPreparation={{ ...optionsPreparation, isFetching: false, isError: true }}
    />
  );
  await user.click(screen.getByRole('button', { name: 'retry' }));
  expect(optionsPreparation.refetch).toHaveBeenCalledOnce();
  const itineraryDays = [
    {
      id: link.dayId,
      day_number: 1,
      title: 'Day',
      activities: [{ id: link.activityId, title: 'Coffee' }],
    },
  ] as import('@/types').ItineraryDay[];
  view.rerender(
    <ExpenseFormSheet
      {...props}
      itineraryDays={itineraryDays}
      optionsPreparation={{ ...optionsPreparation, needsDays: false }}
    />
  );
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ itinerary_activity: link, original_amount: '40' })
  );
});

it('requires explicit unlinking when a source disappeared and removes its missing day', async () => {
  const user = userEvent.setup(),
    onSubmit = vi.fn();
  renderForm({
    onSubmit,
    initialActivity: {
      link: { dayId: 'a'.repeat(24), activityId: 'b'.repeat(24) },
      date: null,
      description: 'Coffee',
      category: 'food',
    },
  });
  await user.type(screen.getByLabelText('amount'), '50');
  expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'detach' }));
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('itinerary_activity');
  expect(onSubmit.mock.calls[0][0].itinerary_day_ids).toEqual([]);
});

it('picks an extra travel item without writing or changing the amount, hides shortcuts for custom descriptions', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  renderForm({ onSubmit });
  const amount = screen.getByLabelText('amount');
  const description = screen.getByLabelText('form.description');
  await user.type(amount, '128');
  await user.click(screen.getByText('form.quick.more'));
  await user.click(screen.getByRole('button', { name: 'form.quick.flight' }));
  expect(description).toHaveValue('form.quick.flight');
  expect(screen.getByRole('button', { name: 'category.transportation' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect((amount as HTMLInputElement).value).toBe('128');
  expect(screen.getByText('form.quick.more').closest('details')?.open).toBe(false);
  await user.type(description, ' Tokyo');
  expect(screen.queryByText('form.quick.more')).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
});

it('queues a shortcut once, waits for acknowledgement and starts a clean second expense', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  let acknowledge!: () => void;
  const onSubmit = vi.fn().mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      })
  );
  renderForm({ onClose, onSubmit });
  const amount = screen.getByLabelText('amount');
  const description = screen.getByLabelText('form.description');
  await user.type(amount, '101.01');
  await user.click(screen.getByRole('button', { name: 'form.quick.taxi' }));
  expect(description).toHaveValue('form.quick.taxi');
  const again = screen.getByRole('button', { name: 'form.quick.saveAnother' });
  await user.click(again);
  expect(again).toBeDisabled();
  fireEvent.submit(amount.closest('form')!);
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    description: 'form.quick.taxi',
    category: 'transportation',
    payer_id: 'me',
    splits: [
      { user_id: 'me', share_amount: 50.51 },
      { user_id: 'ben', share_amount: 50.5 },
    ],
  });
  expect(amount).toHaveValue('101.01');
  acknowledge();
  await waitFor(() => expect(amount).toHaveFocus());
  expect(onClose).not.toHaveBeenCalled();
  expect(description).toHaveValue('');
  expect(amount).toHaveValue('');
  expect(screen.getByRole('button', { name: 'category.transportation' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await user.click(screen.getByRole('button', { name: 'form.quick.coffee' }));
  await user.type(amount, '80');
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledTimes(2);
  expect(onSubmit.mock.calls[1][0]).toMatchObject({
    description: 'form.quick.coffee',
    category: 'food',
    original_amount: '80',
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it('keeps the entry if queueing fails, and never carries activity context into another entry', async () => {
  const user = userEvent.setup();
  const link = { dayId: 'a'.repeat(24), activityId: 'b'.repeat(24) };
  const onSubmit = vi.fn().mockRejectedValueOnce(new Error('queue failed'));
  renderForm({
    onSubmit,
    initialActivity: { link, date: '2028-02-29', description: 'Dinner', category: 'food' },
    itineraryDays: [
      {
        id: link.dayId,
        title: 'Day',
        day_number: 1,
        activities: [{ id: link.activityId, title: 'Dinner' }],
      },
    ] as import('@/types').ItineraryDay[],
  });
  expect(screen.queryByText('form.quick.taxi')).toBeNull();
  const amount = screen.getByLabelText('amount');
  await user.type(amount, '60');
  const again = screen.getByRole('button', { name: 'form.quick.saveAnother' });
  await user.click(again);
  expect(await screen.findByText('queue failed')).toBeVisible();
  expect(amount).toHaveValue('60');
  expect(screen.getByLabelText('form.description')).toHaveValue('Dinner');
  await user.click(again);
  await waitFor(() => expect(amount).toHaveFocus());
  expect(screen.queryByText('detach')).toBeNull();
  await user.type(amount, '70');
  await user.type(screen.getByLabelText('form.description'), 'Raincoat');
  expect(screen.queryByText('form.quick.taxi')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit.mock.calls[2][0]).not.toHaveProperty('itinerary_activity');
  expect(onSubmit.mock.calls[2][0]).toMatchObject({
    itinerary_day_ids: [],
    tags: [],
    attachments: [],
  });
});

it('finds the original by ID across days and keeps accounting fields when choosing or unlinking a duplicate title', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn(),
    onViewActivity = vi.fn();
  const expense = {
    ...buildOptimisticExpense(
      {
        base_currency: 'TWD',
        payer_id: 'me',
        original_amount: 100,
        currency: 'TWD',
        exchange_rate: 1,
        description: 'Dinner',
        category: 'food',
        date: '2026-10-21',
        splits: [
          { user_id: 'me', share_amount: 80 },
          { user_id: 'ben', share_amount: 20 },
        ],
        itinerary_day_ids: ['a'.repeat(24)],
      },
      { tripId: 'trip', id: 'expense', members, createdAt: '2026-10-21' }
    ),
    activity_id: 'd'.repeat(24),
  };
  const itineraryDays = ['a', 'c'].map((key, i) => ({
    id: key.repeat(24),
    day_number: i + 1,
    title: 'Day',
    activities: [{ id: (i ? 'd' : 'b').repeat(24), title: 'Dinner' }],
  })) as import('@/types').ItineraryDay[];
  renderForm({ mode: 'edit', expense, onSubmit, itineraryDays, onViewActivity });
  const select = screen.getByLabelText('linkLabel');
  expect(select).toHaveValue(expense.activity_id);
  await user.click(screen.getByRole('button', { name: 'viewActivity' }));
  expect(onViewActivity).toHaveBeenCalledWith(expense.activity_id);
  await user.selectOptions(select, 'b'.repeat(24));
  expect(screen.queryByRole('button', { name: 'viewActivity' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'save' }));
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    preserve_money: true,
    date: '2026-10-21',
    itinerary_day_ids: ['a'.repeat(24)],
    itinerary_activity: { dayId: 'a'.repeat(24), activityId: 'b'.repeat(24) },
  });
  await user.selectOptions(select, '');
  await user.click(screen.getByRole('button', { name: 'save' }));
  expect(onSubmit.mock.calls[1][0]).toMatchObject({
    preserve_money: true,
    itinerary_activity: null,
    itinerary_day_ids: ['a'.repeat(24)],
  });
});

it('explains the single trip currency and what empty percentage shares mean', async () => {
  const user = userEvent.setup();
  renderForm();
  expect(screen.queryByRole('combobox', { name: 'currency' })).toBeNull();
  await user.click(screen.getByRole('button', { name: /currency.*TWD/ }));
  expect(screen.getByText('singleCurrencyHint')).toBeVisible();
  await user.type(screen.getByLabelText('amount'), '240');
  const toggle = screen.getByRole('button', { name: /form\.splitWith/ });
  await user.click(toggle);
  expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBeVisible();
  await user.click(screen.getByText('split.percent'));
  expect(screen.getByLabelText('Ben · %')).toHaveAccessibleDescription('split.autoRemainder');
  await user.type(screen.getByLabelText('Amy · %'), '37.5');
  expect(screen.getByText('NT$90')).toBeVisible();
  expect(screen.getByText('NT$150')).toBeVisible();
});

it('uses the last submitted foreign currency across trip URLs but gets a fresh rate', async () => {
  const user = userEvent.setup();
  const props = {
    defaultsTripId: 'canonical',
    currencySettings: {
      default_currency: 'TWD',
      currencies: [
        { code: 'JPY', rate: null },
        { code: 'TWD', rate: null },
      ],
    },
  };
  const onSubmit = vi.fn();
  const view = renderForm({ ...props, onSubmit, tripId: 'short-code' });
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  await user.click(screen.getByRole('combobox', { name: 'currency' }));
  await user.click(screen.getByRole('option', { name: /JPY/ }));
  await user.type(screen.getByLabelText('amount'), '100');
  await user.type(screen.getByLabelText('form.description'), 'Tokyo');
  fireEvent.change(screen.getByLabelText('form.exchangeRate'), { target: { value: '0.18' } });
  await user.click(screen.getByRole('button', { name: 'add' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ currency: 'JPY', exchange_rate: '0.18' })
  );
  view.unmount();
  renderForm({ ...props, tripId: 'canonical' });
  expect(screen.getByRole('combobox', { name: 'currency' })).toHaveTextContent('JPY');
  await waitFor(() =>
    expect(screen.getByLabelText('form.exchangeRate')).toHaveValue(0.2156789012345)
  );
  expect(screen.getByLabelText('form.description')).toHaveValue('');
  expect(screen.getByLabelText('amount')).toHaveValue('');
});

it('keeps the rate editable beside the amount and removes the reference date for manual edits', async () => {
  const user = userEvent.setup();
  renderForm({
    currencySettings: {
      default_currency: 'JPY',
      currencies: [
        { code: 'JPY', rate: null },
        { code: 'TWD', rate: null },
      ],
    },
  });
  expect(screen.getByRole('combobox', { name: 'currency' })).toBeVisible();
  const rate = screen.getByLabelText('form.exchangeRate');
  await waitFor(() => expect(rate).toHaveValue(0.2156789012345));
  expect(screen.getByText('form.referenceRateDate')).toBeVisible();
  expect(screen.queryByText('form.tags')).toBeNull();
  await user.clear(rate);
  await user.type(rate, '0.215');
  expect(rate).toHaveFocus();
  expect(rate).toHaveValue(0.215);
  expect(screen.queryByText('form.referenceRateDate')).toBeNull();
  expect(screen.queryByText('form.tags')).toBeNull();
});
