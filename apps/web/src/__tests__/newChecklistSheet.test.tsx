import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, it, vi, expect } from 'vitest';
import ChecklistItemRow from '@/components/trips/detail/checklist/ChecklistItemRow';
import { NewChecklistSheet } from '@/components/trips/detail/checklist/NewChecklistSheet';

vi.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () =>
    Object.assign((key: string) => key, { raw: () => ['passport', 'receipt'] }),
}));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('@/hooks/queries', () => ({
  useCopyableChecklists: () => ({
    data: [
      { trip_id: 'other', trip_name: 'Seoul', lists: [{ title: 'Copy me', items: ['item1'] }] },
    ],
  }),
}));
afterEach(cleanup);
function mount() {
  const create = vi.fn();
  render(
    <NewChecklistSheet
      tripId="trip"
      open
      pending={false}
      onCreate={create}
      onOpenChange={vi.fn()}
    />
  );
  return { create, user: userEvent.setup() };
}

it('keeps an optional name across the copy menu and creates the selected kind in one step', async () => {
  const { create, user } = mount();
  await user.type(screen.getByRole('textbox', { name: 'blankListName' }), '  Documents  ');
  await user.click(screen.getByRole('button', { name: 'copyFromTrip' }));
  await user.click(screen.getByRole('button', { name: 'back' }));
  expect(screen.getByText('quickKindHint')).toBeVisible();
  expect(create).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'kinds.packing' }));
  expect(create).toHaveBeenCalledExactlyOnceWith('Documents', 'packing', []);
});
it.each(['todo', 'packing', 'shopping'])(
  'uses a localized type name for quick creation of %s',
  async (kind) => {
    const { create, user } = mount();
    await user.type(screen.getByRole('textbox', { name: 'blankListName' }), '  {Enter}');
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'kinds.' + kind }));
    expect(create).toHaveBeenCalledExactlyOnceWith('kinds.' + kind, kind, []);
  }
);
it('does not create while a previous list is pending', async () => {
  const create = vi.fn();
  render(<NewChecklistSheet tripId="trip" open pending onCreate={create} onOpenChange={vi.fn()} />);
  for (const button of screen.getAllByRole('button', { name: /^kinds/ }))
    expect(button).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
});
it('keeps template and cross-trip copy semantics separate from the blank list', async () => {
  const { create, user } = mount();
  await user.click(screen.getByText('templates.packing.title'));
  expect(create).toHaveBeenCalledWith('templates.packing.title', 'packing', [
    'passport',
    'receipt',
  ]);
  await user.click(screen.getByText('copyFromTrip'));
  await user.click(screen.getByText('Copy me'));
  expect(create).toHaveBeenLastCalledWith('Copy me', 'todo', ['item1']);
});

it('lets a shopper tap the item label without mixing it up with logging a payment', async () => {
  const user = userEvent.setup();
  const onToggle = vi.fn();
  const onLogExpense = vi.fn();
  const row = (canEdit: boolean) => (
    <ChecklistItemRow
      item={{
        id: 'a',
        text: 'Rail pass',
        done: true,
        done_by: ['me'],
        assignee_id: null,
        assignee_name: null,
      }}
      kind="shopping"
      members={[]}
      checked
      canEdit={canEdit}
      onToggle={onToggle}
      onLogExpense={onLogExpense}
      onRemove={vi.fn()}
      onAssign={vi.fn()}
    />
  );
  const view = render(row(true));
  await user.click(screen.getByRole('button', { name: 'logExpense' }));
  expect(onLogExpense).toHaveBeenCalledTimes(1);
  expect(onToggle).not.toHaveBeenCalled();
  await user.click(screen.getByText('Rail pass'));
  expect(onToggle).toHaveBeenCalledExactlyOnceWith(false);
  view.rerender(row(false));
  expect(screen.getByRole('checkbox', { name: 'Rail pass' })).toBeDisabled();
  await user.click(screen.getByText('Rail pass'));
  expect(onToggle).toHaveBeenCalledTimes(1);
});

it('does not offer a temporary checklist item for updates before the server confirms it', async () => {
  const onToggle = vi.fn();
  const user = userEvent.setup();
  const row = (id: string) => (
    <ChecklistItemRow
      item={{
        id,
        text: 'Station ticket',
        done: false,
        done_by: [],
        assignee_id: null,
        assignee_name: null,
      }}
      kind="packing"
      members={[]}
      checked={false}
      canEdit
      onToggle={onToggle}
      onAssign={vi.fn()}
      onRemove={vi.fn()}
    />
  );
  const view = render(row('optimistic-01'));
  expect(screen.getByRole('status')).toHaveTextContent('pendingSave');
  expect(screen.getByRole('status')).toHaveClass('sr-only');
  expect(screen.getByRole('checkbox')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'itemActions' })).toBeDisabled();
  await user.click(screen.getByText('Station ticket'));
  expect(onToggle).not.toHaveBeenCalled();
  view.rerender(row('confirmed'));
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(screen.getByText('Station ticket'));
  expect(onToggle).toHaveBeenCalledExactlyOnceWith(true);
});
