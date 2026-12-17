import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useDialog } from '@/hooks/useDialog';

it('keeps the next activity through the prior exit animation and clears an unprefilled reopen', () => {
  vi.useFakeTimers();
  try {
    const { result, unmount } = renderHook(() => useDialog<{ title: string }>());
    act(() => result.current.openDialog({ title: 'Dinner' }));
    act(() => result.current.closeDialog());
    act(() => result.current.openDialog({ title: 'Rail' }));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.data?.title).toBe('Rail');
    act(() => result.current.closeDialog());
    act(() => result.current.openDialog());
    expect(result.current.data).toBeNull();
    unmount();
  } finally {
    vi.useRealTimers();
  }
});
