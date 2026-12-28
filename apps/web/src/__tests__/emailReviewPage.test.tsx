import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import EmailChangeReviewPage from '@/app/(auth)/email-change/page';

const review = vi.hoisted(() => vi.fn());
vi.mock('@/actions/auth.actions', () => ({ reviewEmailChange: review }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
const token = 'a'.repeat(24) + '.' + 'b'.repeat(43);
const email = 'new@example.invalid';
const result = (status: string) => ({ success: true, data: { status, email } });

beforeEach(() => {
  review.mockReset().mockResolvedValue(result('pending'));
  window.history.replaceState(null, '', '/email-change#' + token);
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it('strips the fragment, only previews on mount and allows explicit approval or cancellation', async () => {
  render(
    <StrictMode>
      <EmailChangeReviewPage />
    </StrictMode>
  );
  await screen.findByText(email);
  expect(window.location.hash).toBe('');
  expect(review.mock.calls).toEqual([[token, 'preview']]);
  review.mockResolvedValueOnce(result('approved'));
  fireEvent.click(screen.getByRole('button', { name: 'approve' }));
  await screen.findByText('approved');
  expect(review).toHaveBeenLastCalledWith(token, 'approve');
  expect(screen.queryByRole('button', { name: 'approve' })).toBeNull();
  review.mockResolvedValueOnce({ success: true, data: { status: 'cancelled' } });
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  await screen.findByText('cancelled');
  expect(review).toHaveBeenLastCalledWith(token, 'cancel');
  expect(screen.queryByText(email)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('recovers a lost response by re-reading, without replaying a decision', async () => {
  render(<EmailChangeReviewPage />);
  await screen.findByText('pending');
  review
    .mockRejectedValueOnce(new Error('private ' + token))
    .mockResolvedValueOnce(result('approved'));
  fireEvent.click(screen.getByRole('button', { name: 'approve' }));
  await screen.findByText('unknown');
  expect(document.body.textContent).not.toContain(token);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'check' }));
  await screen.findByText('approved');
  expect(review.mock.calls.map(([, action]) => action)).toEqual(['preview', 'approve', 'preview']);
});

it('does not offer decisions without a valid capability', async () => {
  window.history.replaceState(null, '', '/email-change?token=' + token);
  render(<EmailChangeReviewPage />);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('invalid'));
  expect(review).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).toBeNull();
});
