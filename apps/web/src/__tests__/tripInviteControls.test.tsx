import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ShareCode } from '@/components/trips/ShareCode';
import { ROUTES } from '@/constants/routes';

const mocks = vi.hoisted(() => ({ trackProductEvent: vi.fn(), toast: vi.fn() }));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: mocks.trackProductEvent }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('shows the whole join URL, copies the current code, and omits native sharing on unsupported devices', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('permission denied'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const { rerender } = render(<ShareCode hashCode="tripold" />);
  expect(screen.getByText(window.location.origin + ROUTES.JOIN('tripold'))).toBeVisible();
  expect(screen.queryByRole('button', { name: 'shareLink' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'copyInviteLink' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('inviteCopyFailed');
  expect(mocks.trackProductEvent).not.toHaveBeenCalled();
  rerender(<ShareCode hashCode="tripnew" />);
  fireEvent.click(screen.getByRole('button', { name: 'copyInviteLink' }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce());
  expect(writeText).toHaveBeenLastCalledWith(window.location.origin + ROUTES.JOIN('tripnew'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mocks.trackProductEvent).toHaveBeenCalledOnce();
});

it('sends only the displayed URL and title to the share menu after a click, and respects cancellation', async () => {
  const share = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('cancel', 'AbortError'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share });
  render(<ShareCode hashCode="tripabc" title="Join trip" />);
  expect(share).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'shareLink' });
  fireEvent.click(button);
  await waitFor(() =>
    expect(share).toHaveBeenCalledExactlyOnceWith({
      title: 'Join trip',
      url: window.location.origin + ROUTES.JOIN('tripabc'),
    })
  );
  expect(mocks.trackProductEvent).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(mocks.trackProductEvent).toHaveBeenCalledOnce());
});
