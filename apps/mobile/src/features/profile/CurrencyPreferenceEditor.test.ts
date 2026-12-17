import { expect, it, vi } from 'vitest';
import { ApiClient } from '@/api/client';
import { SessionManager } from '@/api/session';
import { CurrencyPreferenceEditor } from './CurrencyPreferenceEditor';

const ok = (data: unknown) => Response.json({ data });
async function setup(patch?: (body: unknown) => Promise<Response>) {
  let active = true;
  let current = 'TWD';
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/login')) {
      const { username } = JSON.parse(String(init?.body));
      return ok({
        user: { id: (username === 'alice' ? 'a' : 'b').repeat(24), username, displayName: 'Demo' },
        accessToken: 'test',
        refreshToken: 'refresh',
        expiresIn: 900,
      });
    }
    if (url.endsWith('/capabilities'))
      return ok({
        ledgerContractVersion: 2,
        moneyScale: 2,
        supportedBaseCurrencies: ['TWD', 'JPY', 'USD'],
        nonTwdCreationEnabled: false,
      });
    expect(url).toBe('https://example.invalid/api/v2/me/currency-preference');
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      if (patch) return patch(body);
      current = body.preferredCurrency;
    }
    return ok({ preferredCurrency: current });
  });
  const store = { get: async () => null, set: vi.fn(async () => {}), clear: async () => {} };
  const manager = new SessionManager(
    new ApiClient('https://example.invalid/api/v1', fetcher),
    store,
    async () => {}
  );
  await manager.login('alice', 'password');
  const editor = new CurrencyPreferenceEditor(manager, () => active);
  return {
    manager,
    editor,
    fetcher,
    store,
    setActive: (value: boolean) => {
      active = value;
    },
    remote: (value: string) => {
      current = value;
    },
    writes: () => fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
  };
}

it('uses the current account only and separates report choices from allowed creation currencies', async () => {
  const { editor, writes, store, remote } = await setup();
  await editor.choose('JPY');
  await editor.read();
  expect(editor.getSnapshot()).toMatchObject({ current: 'TWD', codes: ['TWD', 'JPY', 'USD'] });
  await editor.choose('TWD');
  await editor.choose('EUR');
  expect(writes()).toHaveLength(0);
  await Promise.all([editor.choose('JPY'), editor.choose('USD'), editor.read()]);
  expect(writes()).toHaveLength(1);
  expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({ preferredCurrency: 'JPY' });
  expect(editor.getSnapshot()).toMatchObject({ current: 'JPY', saved: true });
  remote('USD');
  await editor.read();
  expect(editor.getSnapshot()).toMatchObject({ current: 'USD', saved: false });
  expect(store.set).toHaveBeenCalledTimes(1);
});

it('requires a new GET after losing a write response, even if the first reading fails', async () => {
  const { editor, remote, writes } = await setup(async () => {
    throw new Error('unreachable');
  });
  await editor.read();
  await editor.choose('JPY');
  expect(editor.getSnapshot()).toMatchObject({ uncertain: true, saved: false });
  await editor.choose('USD');
  remote('invalid');
  await editor.read();
  expect(editor.getSnapshot().uncertain).toBe(true);
  remote('JPY');
  await editor.read();
  expect(editor.getSnapshot()).toMatchObject({ current: 'JPY', uncertain: false, saved: false });
  expect(writes()).toHaveLength(1);
});

it('prevents network writes offline, in the background or after leaving the form', async () => {
  const { editor, setActive, writes, fetcher } = await setup();
  await editor.read();
  setActive(false);
  await editor.choose('JPY');
  expect(editor.getSnapshot().error).toMatchObject({ code: 'PROFILE_OFFLINE' });
  expect(writes()).toHaveLength(0);
  setActive(true);
  editor.dispose();
  const calls = fetcher.mock.calls.length;
  await editor.read();
  await editor.choose('USD');
  expect(fetcher).toHaveBeenCalledTimes(calls);
});

it.each(['alice', 'bob'])(
  'ignores late responses and disallows reuse after a new login by %s',
  async (next) => {
    let complete!: (value: Response) => void;
    const late = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const { editor, manager, writes } = await setup(async () => late);
    await editor.read();
    const writing = editor.choose('USD');
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    await manager.login(next, 'password');
    complete(ok({ preferredCurrency: 'USD' }));
    await writing;
    await editor.choose('JPY');
    expect(editor.getSnapshot().current).toBe('TWD');
    expect(editor.getSnapshot().saved).toBe(false);
    expect(writes()).toHaveLength(1);
  }
);
