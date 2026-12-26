import { Profiler, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TripExpenses from '@/components/trips/detail/TripExpenses';
import { EMPTY_EXPENSE_FILTERS } from '@/lib/expenseFilters';
import type { Expense, Member } from '@/types';
import { localDateKey } from '@/lib/tripStatus';

vi.mock('@/hooks/queries', () => ({ useCommentCounts: () => ({ data: {} }) }));
const download = vi.hoisted(() => vi.fn());
vi.mock('@/components/export', () => ({
  ExportMenu: ({
    build,
    disabled,
    scopeLabel,
  }: {
    build: (format: 'json') => { content: string };
    disabled: boolean;
    scopeLabel?: string;
  }) => (
    <button
      disabled={disabled}
      onClick={() => download(JSON.parse(build('json').content).expenses)}
    >
      {scopeLabel ?? 'export all'}
    </button>
  ),
}));
vi.mock('@/components/trips/detail/ExpenseListItem', () => ({
  default: ({ expense, onDelete }: { expense: Expense; onDelete: (id: string) => void }) => (
    <button data-testid="row" onClick={() => onDelete(expense.id)}>
      {expense.description}
    </button>
  ),
}));
afterEach(cleanup);
const expenses: Expense[] = Array.from({ length: 45 }, (_, i) => ({
  id: String(i),
  trip_id: 't1',
  payer_id: 'u1',
  payer_name: 'Alice',
  amount: 10,
  original_amount: 10,
  currency: 'TWD',
  exchange_rate: 1,
  description: i === 44 ? 'Sushi' : `Coffee ${i}`,
  category: 'food',
  date: '2026-09-08',
  created_at: '2026-09-08',
  splits: [],
  attachments: [],
  itinerary_day_ids: [],
  tags: [],
}));
const noop = () => {};
const members: [] = [];
function Harness({
  onDelete = noop,
  data = expenses,
  userId,
}: {
  onDelete?: (id: string) => void;
  data?: Expense[];
  userId?: string;
}) {
  const [filters, setFilters] = useState(EMPTY_EXPENSE_FILTERS);
  return (
    <TripExpenses
      tripId="t1"
      expenses={data}
      currentUserId={userId}
      members={
        userId
          ? ([
              { id: 'u1', display_name: 'Alice' },
              { id: 'u2', display_name: 'Ben' },
            ] as Member[])
          : members
      }
      isCurrentUserMember={!!userId}
      isCurrentUserAdmin={false}
      filters={filters}
      onFiltersChange={setFilters}
      onAdd={noop}
      onEdit={noop}
      onDelete={onDelete}
    />
  );
}

it('commits the input before replacing results and marks the old results busy', () => {
  const commits: { input: string; count: number; busy: boolean }[] = [];
  render(
    <Profiler
      id="search"
      onRender={() => {
        const input = document.querySelector<HTMLInputElement>('#expense-search');
        if (input)
          commits.push({
            input: input.value,
            count: screen.queryAllByTestId('row').length,
            busy: !!document.querySelector('[aria-busy="true"]'),
          });
      }}
    >
      <Harness />
    </Profiler>
  );
  fireEvent.change(screen.getByLabelText('search'), { target: { value: 'Sushi' } });
  expect(commits).toContainEqual({ input: 'Sushi', count: 20, busy: true });
  expect(commits.at(-1)).toEqual({ input: 'Sushi', count: 1, busy: false });
  expect(screen.getByTestId('row')).toHaveTextContent('Sushi');
});

it('exports every matching expense before pagination and disables empty results', () => {
  render(<Harness />);
  expect(screen.getAllByTestId('row')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'export all' }));
  expect(download.mock.calls[0][0]).toHaveLength(45);
  const input = screen.getByLabelText('search');
  fireEvent.change(input, { target: { value: 'Coffee' } });
  fireEvent.click(screen.getByRole('button', { name: 'expense.filtered' }));
  const matches: Expense[] = download.mock.calls[1][0];
  expect(matches).toHaveLength(44);
  expect(matches.some((expense) => expense.description === 'Sushi')).toBe(false);
  fireEvent.change(input, { target: { value: 'absent' } });
  expect(screen.getByRole('button', { name: 'expense.filtered' })).toBeDisabled();
});

it('resets progressive rows on settled search/clear and keeps the selected expense id', () => {
  const onDelete = vi.fn();
  render(<Harness onDelete={onDelete} />);
  fireEvent.click(screen.getByRole('button', { name: /showMore/ }));
  expect(screen.getAllByTestId('row')).toHaveLength(40);
  fireEvent.change(screen.getByLabelText('search'), { target: { value: 'Sushi' } });
  fireEvent.click(screen.getByTestId('row'));
  expect(onDelete).toHaveBeenCalledWith('44');
  fireEvent.change(screen.getByLabelText('search'), { target: { value: '' } });
  expect(screen.getAllByTestId('row')).toHaveLength(20);
  fireEvent.change(screen.getByLabelText('search'), { target: { value: 'missing' } });
  expect(screen.getByText('noFilterResults')).toBeInTheDocument();
  expect(screen.getByLabelText('search')).toHaveValue('missing');
});

it('recovers from an empty search in one tap via the input clear button or the empty state', () => {
  render(<Harness />);
  const input = screen.getByLabelText('search');
  expect(screen.queryByRole('button', { name: 'clearSearch' })).toBeNull();

  fireEvent.change(input, { target: { value: 'missing' } });
  fireEvent.click(screen.getByRole('button', { name: 'clearSearch' }));
  expect(input).toHaveValue('');
  expect(screen.getAllByTestId('row')).toHaveLength(20);

  fireEvent.change(input, { target: { value: 'missing' } });
  fireEvent.click(screen.getByRole('button', { name: /clearSearchAndFilters/ }));
  expect(input).toHaveValue('');
  expect(screen.getAllByTestId('row')).toHaveLength(20);
});

it('moves focus between quick filters without changing a selection or intercepting browser shortcuts', () => {
  render(<Harness userId="u1" />);
  const today = screen.getByRole('button', { name: 'today' });
  const payer = screen.getByRole('button', { name: 'paidByMe' });
  const last = screen.getByRole('button', { name: 'includesMe' });
  today.focus();
  fireEvent.keyDown(today, { key: 'ArrowRight' });
  expect(payer).toHaveFocus();
  fireEvent.keyDown(payer, { key: 'ArrowLeft', altKey: true });
  expect(payer).toHaveFocus();
  fireEvent.keyDown(payer, { key: 'End' });
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, { key: 'Home' });
  expect(today).toHaveFocus();
  expect(payer).toHaveAttribute('aria-pressed', 'false');
});

it('keeps keyboard focus in the row when clearing a quick filter removes the clear button', () => {
  render(<Harness userId="u1" />);
  const today = screen.getByRole('button', { name: 'today' });
  fireEvent.click(today);
  const clear = screen.getByRole('button', { name: 'filterClear' });
  clear.focus();
  fireEvent.click(clear);
  expect(clear).not.toBeInTheDocument();
  expect(today).toHaveFocus();
  expect(today).toHaveAttribute('aria-pressed', 'false');
});

it('combines quick filters with search and advanced dates and exports the same results', () => {
  const today = localDateKey();
  render(
    <Harness
      userId="u1"
      data={[
        {
          ...expenses[0],
          date: today,
          splits: [{ user_id: 'u1', username: 'alice', display_name: 'Alice', share_amount: 10 }],
        },
        { ...expenses[1], date: today, payer_id: 'u2' },
        { ...expenses[2], date: '2022-01-01', category: 'transportation' },
        { ...expenses[44], date: today, category: 'transportation' },
      ]}
    />
  );
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  press('today');
  expect(screen.getAllByTestId('row')).toHaveLength(3);
  press('paidByMe');
  expect(screen.getAllByTestId('row')).toHaveLength(2);
  press('includesMe');
  expect(screen.getByTestId('row')).toHaveTextContent('Coffee 0');
  press('includesMe');
  press('transportation');
  expect(screen.getByTestId('row')).toHaveTextContent('Sushi');
  press('filters');
  expect(screen.getByLabelText('dateFrom')).toHaveValue(today);
  expect(screen.getByLabelText('dateTo')).toHaveValue(today);
  fireEvent.change(screen.getByLabelText('dateFrom'), { target: { value: '2021-01-01' } });
  expect(screen.getByRole('button', { name: 'today' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.change(screen.getByLabelText('search'), { target: { value: 'Coffee' } });
  expect(screen.getByTestId('row')).toHaveTextContent('Coffee 2');
  press('expense.filtered');
  expect(download.mock.lastCall?.[0]).toHaveLength(1);
  press('filterClear');
  expect(screen.getAllByTestId('row')).toHaveLength(4);
});

it('hides account filters for a reader without member access', () => {
  render(<Harness />);
  expect(screen.queryByText('paidByMe')).toBeNull();
  expect(screen.queryByText('includesMe')).toBeNull();
});

it('closes the filter panel from "view results" while keeping the chosen conditions', () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText('search'), { target: { value: 'Sushi' } });
  fireEvent.click(screen.getByRole('button', { name: 'filters' }));
  fireEvent.click(screen.getByRole('button', { name: /viewResults/ }));
  expect(screen.queryByLabelText('dateFrom')).toBeNull();
  expect(screen.getByLabelText('search')).toHaveValue('Sushi');
  expect(screen.getAllByTestId('row')).toHaveLength(1);
});
