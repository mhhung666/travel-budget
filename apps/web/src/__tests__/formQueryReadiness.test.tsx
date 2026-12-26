import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReadState } from '@/lib/queryReadState';

const mocks = vi.hoisted(() => ({
  shell: vi.fn(),
  user: vi.fn(),
  members: vi.fn(),
  days: vi.fn(),
  tags: vi.fn(),
}));
vi.mock('@/hooks/queries', () => ({
  useTripShell: mocks.shell,
  useCurrentUser: mocks.user,
  useMembers: mocks.members,
  useItinerary: mocks.days,
  useExpenseTags: mocks.tags,
  useExpenseMutations: () => ({}),
  useTripMutations: () => ({}),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));
import { useTripSpace } from '@/hooks/useTripSpace';
import { QueryReadDialog } from '@/components/common/QueryReadDialog';
import { combineReadStates } from '@/lib/queryReadState';

const read = (data: unknown): ReadState => ({ data, refetch: vi.fn(), isPending: false });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.shell.mockReturnValue(read({ role: 'member' }));
  mocks.user.mockReturnValue(read({ id: 'user' }));
  mocks.members.mockReturnValue(read([{ id: 'user' }]));
  mocks.days.mockReturnValue(read([]));
  mocks.tags.mockReturnValue(read([]));
});
afterEach(cleanup);

it.each(['shell', 'user', 'members'] as const)(
  'does not open a form when %s fails, even with cached data',
  (key) => {
    const successful = mocks[key]();
    mocks[key].mockReturnValue({ ...successful, isError: true });
    const { result, rerender } = renderHook(() => useTripSpace('trip', true));
    expect(result.current.formReady).toBe(false);
    expect(result.current.formQuery.isError).toBe(true);
    mocks[key].mockReturnValue(successful);
    rerender();
    expect(result.current.formReady).toBe(true);
  }
);

it('accepts successful empty optional metadata but not a null current user', () => {
  const { result, rerender } = renderHook(() => useTripSpace('trip', true));
  expect(result.current.formReady).toBe(true);
  mocks.user.mockReturnValue(read(null));
  rerender();
  expect(result.current.formReady).toBe(false);
});

it('requires the current user in the roster before calculating default shares', () => {
  mocks.members.mockReturnValue(read([{ id: 'another-user' }]));
  const { result } = renderHook(() => useTripSpace('trip', true));
  expect(result.current.formReady).toBe(false);
});

it('warms only the current member roster and shares it with both entry points', () => {
  const { result, rerender } = renderHook(({ id, open }) => useTripSpace(id, open), {
    initialProps: { id: 'trip', open: false },
  });
  expect(mocks.user).toHaveBeenLastCalledWith(true);
  expect(mocks.members).toHaveBeenLastCalledWith('trip', true);
  expect(result.current.formReady).toBe(true);
  expect(mocks.days).toHaveBeenLastCalledWith('trip', false);
  expect(mocks.tags).toHaveBeenLastCalledWith('trip', false);
  rerender({ id: 'trip', open: true });
  expect(mocks.days).toHaveBeenLastCalledWith('trip', true);
  expect(mocks.tags).toHaveBeenLastCalledWith('trip', true);
  mocks.members.mockReturnValue(read(undefined));
  rerender({ id: 'another', open: false });
  expect(mocks.members).toHaveBeenLastCalledWith('another', true);
  expect(result.current.formReady).toBe(false);
});

it.each([read(undefined), read({ role: null }), { ...read({ role: 'member' }), isError: true }])(
  'never starts private form reads for unresolved or denied access',
  (shell) => {
    mocks.shell.mockReturnValue(shell);
    const { result } = renderHook(() => useTripSpace('trip', true));
    expect(result.current.formReady).toBe(false);
    expect(mocks.user).toHaveBeenCalledWith(false);
    expect(mocks.members).toHaveBeenCalledWith('trip', false);
    expect(mocks.days).toHaveBeenCalledWith('trip', false);
    expect(mocks.tags).toHaveBeenCalledWith('trip', false);
  }
);

it.each(['days', 'tags'] as const)('isolates %s failures from the basic split', async (key) => {
  const failed = { ...read([]), isError: true };
  mocks[key].mockReturnValue(failed);
  const { result } = renderHook(() => useTripSpace('trip', true));
  expect(result.current.formReady).toBe(true);
  expect(result.current.optionsPreparation?.isError).toBe(true);
  expect(result.current.optionsPreparation?.needsDays).toBe(key === 'days');
  await result.current.optionsPreparation?.refetch();
  expect(failed.refetch).toHaveBeenCalledOnce();
  expect(mocks[key === 'tags' ? 'days' : 'tags']().refetch).not.toHaveBeenCalled();
  expect(mocks.members().refetch).not.toHaveBeenCalled();
});

it('aggregates only supplied reads and retries all dependencies', async () => {
  const a = read(null);
  const b = read([]);
  const combined = combineReadStates([a, b]);
  expect(combined.data).toBe(true);
  await combined.refetch();
  expect(a.refetch).toHaveBeenCalledOnce();
  expect(b.refetch).toHaveBeenCalledOnce();
});

it.each(['error', 'paused', 'pending', 'denied'] as const)(
  'keeps a %s form bootstrap dismissible',
  (state) => {
    const onClose = vi.fn();
    const refetch = vi.fn();
    render(
      <QueryReadDialog
        query={{
          data: state === 'denied' ? true : undefined,
          isError: state === 'error',
          isPaused: state === 'paused',
          isFetching: state === 'pending',
          refetch,
        }}
        onClose={onClose}
      />
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    if (state === 'error' || state === 'denied') {
      fireEvent.click(screen.getByRole('button', { name: 'retry' }));
      expect(refetch).toHaveBeenCalledOnce();
    }
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  }
);
