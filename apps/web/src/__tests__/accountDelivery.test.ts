// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { deliverAccountEmail, deliverAccountReset } from '@/lib/accountAdapter';

const h = vi.hoisted(() => ({
  origin: 'https://travel.example.test',
  batch: vi.fn(),
  single: vi.fn(),
  log: vi.fn(),
}));
vi.mock('next-intl', () => vi.importActual('next-intl'));
vi.mock('@/lib/mongodb', () => ({ dbConnect: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: h.log } }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ APP_URL: h.origin }),
  getResendConfig: () => ({ from: 'app@example.test', apiKey: 'local' }),
}));
vi.mock('resend', () => ({
  Resend: class {
    batch = { send: h.batch };
    emails = { send: h.single };
  },
}));

const review = { email: 'current@example.test', token: 'local-review-token', locale: 'zh' };
const destination = 'new@example.test';
const code = '039274';
const send = () => deliverAccountEmail(destination, code, 'en', review);
beforeEach(() => {
  vi.resetAllMocks();
  h.origin = 'https://travel.example.test';
});

it('keeps the current-mailbox link and new-mailbox code in separate envelopes', async () => {
  h.batch.mockResolvedValue({ data: { data: [{ id: 'review' }, { id: 'code' }] } });
  h.origin += '/';
  expect(await send()).toBe(true);
  const [approval, verification] = h.batch.mock.calls[0][0];
  expect(approval.to).toBe(review.email);
  expect(verification.to).toBe(destination);
  for (const part of ['text', 'html']) {
    expect(approval[part]).toContain(h.origin + 'email-change#' + review.token);
    expect(approval[part]).not.toContain(code);
    expect(verification[part]).toContain(code);
    expect(verification[part]).not.toContain(review.token);
  }
});

it.each([
  '',
  'http://travel.example.test',
  'https://user@travel.example.test',
  'https://travel.example.test/other',
  'https://travel.example.test?host=unsafe',
])('fails closed before sending either email for an invalid APP_URL: %s', async (origin) => {
  h.origin = origin;
  expect(await send()).toBe(false);
  expect(h.batch).not.toHaveBeenCalled();
});

it.each([
  { data: undefined },
  { data: [{ id: 'review' }] },
  { data: [{ id: 'review' }, {}] },
  { data: [{ id: 'same' }, { id: 'same' }] },
])('requires two distinct delivery acknowledgements: %j', async (data) => {
  h.batch.mockResolvedValue({ data });
  expect(await send()).toBe(false);
});

it('does not log echoed mail contents on provider errors or exceptions', async () => {
  const message = [destination, code, review.token].join(' ');
  for (const transport of [h.single, h.batch]) {
    transport
      .mockResolvedValueOnce({ error: { statusCode: 422, message } })
      .mockRejectedValueOnce(new Error(message));
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await deliverAccountReset(destination, code, 'en')).toBe(false);
    expect(await send()).toBe(false);
  }
  expect(h.log).toHaveBeenCalledTimes(4);
  for (const args of h.log.mock.calls) {
    expect(args).not.toContainEqual(expect.any(Error));
    expect(JSON.stringify(args)).not.toContain(message);
  }
});
