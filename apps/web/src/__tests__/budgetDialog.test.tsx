import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MAX_EXPENSE_AMOUNT } from '@travel-budget/contracts';
import userEvent from '@testing-library/user-event';
import BudgetDialog from '@/components/trips/detail/dialogs/BudgetDialog';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('BudgetDialog', { timeout: 15_000 }, () => {
  it('prioritizes the total budget and keeps category details collapsed when unused', async () => {
    const user = userEvent.setup();

    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        budget={{ total: 30000, categories: [] }}
      />
    );

    expect(screen.getByLabelText('dialog.totalLabel')).toHaveValue('30000');
    expect(screen.getByText('dialog.private')).toBeInTheDocument();
    expect(screen.queryByLabelText('food')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /dialog.categoriesTitle/ }));
    expect(screen.getByLabelText('food')).toBeInTheDocument();
  });

  it('submits the total and configured category amounts', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={onSubmit}
        budget={{ total: 30000, categories: [{ category: 'food', amount: 8000 }] }}
      />
    );

    const food = screen.getByLabelText('food');
    await user.clear(food);
    await user.type(food, '9000');
    await user.click(screen.getByRole('button', { name: 'dialog.save' }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        base_currency: 'TWD',
        expected_revision: undefined,
        total: 30000,
        categories: [{ category: 'food', amount: 9000 }],
      })
    );
  });

  it('compares category totals at cent precision without flagging a zero overage', () => {
    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        budget={{
          total: 0.3,
          categories: [
            { category: 'food', amount: 0.1 },
            { category: 'transportation', amount: 0.2 },
          ],
        }}
      />
    );
    const food = screen.getByLabelText('food');
    expect(screen.getByText('dialog.fullyAllocated')).toBeVisible();
    expect(screen.queryByText('dialog.overAllocated')).toBeNull();
    fireEvent.change(food, { target: { value: '0.11' } });
    expect(screen.getByText('dialog.overAllocated')).toBeVisible();
    expect(screen.getByRole('button', { name: 'dialog.save' })).toBeEnabled();
    fireEvent.change(food, { target: { value: '0.09' } });
    expect(screen.getByText('dialog.unallocated')).toBeVisible();
  });

  it('clears every field as a reversible draft before saving', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={onSubmit}
        budget={{ total: 30000, categories: [{ category: 'food', amount: 8000 }] }}
      />
    );

    await user.click(screen.getByRole('button', { name: 'dialog.clear' }));
    expect(screen.getByLabelText('dialog.totalLabel')).toHaveValue('');
    expect(screen.getByLabelText('food')).toHaveValue('');

    await user.click(screen.getByRole('button', { name: 'dialog.save' }));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        base_currency: 'TWD',
        expected_revision: undefined,
        total: null,
        categories: [],
      })
    );
  });

  it.each([
    ['999,999,999,999', 'amountLimit'],
    ['1000000000.01', 'amountLimit'],
    ['-2', 'invalidAmount'],
    ['10.001', 'invalidAmount'],
    ['1,2', 'invalidAmount'],
    ['1e', 'invalidAmount'],
  ])('retains invalid input %s without saving or clearing a limit', async (text, reason) => {
    const save = vi.fn();
    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={save}
        budget={{ total: 100, categories: [] }}
      />
    );
    const field = screen.getByLabelText('dialog.totalLabel');
    fireEvent.change(field, { target: { value: text } });
    expect(field).toHaveValue(text);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('dialog.' + reason);
    expect(screen.getByRole('button', { name: 'dialog.save' })).toBeDisabled();
    fireEvent.submit(field.closest('form')!);
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps category errors discoverable when collapsed and accepts the exact limit', async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={save}
        budget={{ total: 100, categories: [{ category: 'food', amount: 30 }] }}
      />
    );
    fireEvent.change(screen.getByLabelText('dialog.totalLabel'), {
      target: { value: '1,000,000,000.00' },
    });
    fireEvent.change(screen.getByLabelText('food'), { target: { value: '1000000000.01' } });
    expect(screen.getByLabelText('food')).toHaveAccessibleDescription('dialog.amountLimit');
    const toggle = screen.getByRole('button', { name: /dialog.categoriesTitle/ });
    await user.click(toggle);
    expect(toggle).toHaveTextContent('dialog.amountLimit');
    expect(screen.getByRole('button', { name: 'dialog.save' })).toBeDisabled();
    await user.click(toggle);
    fireEvent.change(screen.getByLabelText('food'), {
      target: { value: String(MAX_EXPENSE_AMOUNT) },
    });
    await user.click(screen.getByRole('button', { name: 'dialog.save' }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        total: MAX_EXPENSE_AMOUNT,
        categories: [{ category: 'food', amount: MAX_EXPENSE_AMOUNT }],
      })
    );
  });

  it.each([
    ['VALIDATION_ERROR', 'invalidAmount'],
    ['ledger.VALIDATION_ERROR', 'invalidAmount'],
    ['INTERNAL_ERROR', 'saveFailed'],
  ])('does not expose %s after a rejected write', async (code, key) => {
    const user = userEvent.setup();
    render(
      <BudgetDialog
        open
        onClose={vi.fn()}
        onSubmit={vi.fn().mockRejectedValue(new Error(code))}
        budget={null}
      />
    );
    await user.click(screen.getByRole('button', { name: 'dialog.save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('dialog.' + key);
    expect(screen.queryByText(code)).toBeNull();
  });
});
