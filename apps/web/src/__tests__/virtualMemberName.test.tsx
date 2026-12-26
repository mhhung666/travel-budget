import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AddVirtualMemberDialog from '@/components/trips/detail/dialogs/AddVirtualMemberDialog';
import { MemberReviewForm } from '@/app/(app)/settings/assistants/members/[id]/MemberReviewForm';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const names = ['MH Hung', '小林'];
const add = () => screen.getByRole('button', { name: 'add' });
const check = () => screen.getByRole('checkbox', { name: 'confirmDuplicate' });
const input = () => screen.getByLabelText('virtualMemberName');

it('compares Unicode, spacing and case without rewriting a confirmed name', async () => {
  const submit = vi.fn();
  const user = userEvent.setup();
  render(<AddVirtualMemberDialog open existingNames={names} onClose={vi.fn()} onSubmit={submit} />);
  await user.type(input(), '  ＭＨ　 hung  ');
  expect(input()).toHaveAccessibleDescription('duplicateName');
  expect(add()).toBeDisabled();
  await user.keyboard('{Enter}');
  fireEvent.submit(input().closest('form')!);
  expect(submit).not.toHaveBeenCalled();
  await user.click(check());
  expect(add()).toBeEnabled();
  await user.click(add());
  await waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith('ＭＨ　 hung'));
});

it('requires a new acknowledgement after editing, a new collision, or reopening', async () => {
  const submit = vi.fn();
  const ui = (open = true, existingNames = names) => (
    <AddVirtualMemberDialog
      open={open}
      existingNames={existingNames}
      onClose={vi.fn()}
      onSubmit={submit}
    />
  );
  const view = render(ui());
  const enter = (value: string) => fireEvent.change(input(), { target: { value } });
  enter('MH Hung');
  fireEvent.click(check());
  enter('小林');
  expect(check()).not.toBeChecked();
  expect(add()).toBeDisabled();
  fireEvent.click(check());
  view.rerender(ui(true, [...names, '小林']));
  expect(add()).toBeDisabled();
  fireEvent.click(check());
  view.rerender(ui(false));
  view.rerender(ui());
  expect(input()).toHaveValue('');
  enter('小林');
  expect(add()).toBeDisabled();
  enter('小林（大學）');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(add()).toBeEnabled();
  fireEvent.click(add());
  await waitFor(() => expect(submit).toHaveBeenCalledWith('小林（大學）'));
});

it('keeps a failed add editable and explains the next step without an internal code', async () => {
  const submit = vi.fn().mockRejectedValue(new Error('INTERNAL_ERROR'));
  render(<AddVirtualMemberDialog open existingNames={names} onClose={vi.fn()} onSubmit={submit} />);
  fireEvent.change(input(), { target: { value: '森' } });
  fireEvent.click(add());
  expect(await screen.findByRole('alert')).toHaveTextContent('addVirtualFailed');
  expect(screen.queryByText('INTERNAL_ERROR')).toBeNull();
  expect(input()).toHaveValue('森');
  expect(input()).toBeEnabled();
});

it.each(['target-id', null])(
  'checks the entered draft name and leaves discard available (%s)',
  async (memberId) => {
    const decide = vi.fn().mockResolvedValue(null);
    const user = userEvent.setup();
    render(
      <MemberReviewForm
        memberId={memberId}
        previousName={memberId ? '舊名' : null}
        displayName="Mh Hung"
        existingNames={names}
        decide={decide}
      />
    );
    const accept = screen.getByRole('button', { name: memberId ? 'applyRename' : 'applyVirtual' });
    expect(accept).toBeDisabled();
    expect(screen.getByRole('button', { name: 'discard' })).toBeEnabled();
    await user.click(check());
    expect(accept).toBeEnabled();
    fireEvent.change(screen.getByLabelText('memberName'), { target: { value: '小林' } });
    expect(accept).toBeDisabled();
    expect(decide).not.toHaveBeenCalled();
    await user.click(check());
    await user.click(accept);
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
    expect(Object.fromEntries(decide.mock.calls[0][1])).toEqual({
      decision: 'apply',
      displayName: '小林',
    });
  }
);
