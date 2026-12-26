import { useState } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CreateTripDialog from '@/components/trips/CreateTripDialog';
import EditTripDialog from '@/components/trips/detail/dialogs/EditTripDialog';
import type { Trip } from '@/types';
import { expectNoSeriousAxeViolations } from '@/test/axe';
import zh from '@/i18n/messages/zh.json';
import cn from '@/i18n/messages/zh-CN.json';
import en from '@/i18n/messages/en.json';
import jp from '@/i18n/messages/jp.json';

vi.unmock('next-intl');
const h = vi.hoisted(() => ({
  userId: 'user-1',
  preferred: 'TWD',
  desktop: true,
  online: true,
  read: vi.fn(),
  confirm: vi.fn(),
  add: vi.fn(),
  close: vi.fn(),
  success: vi.fn(),
  friends: [] as { user: { id: string; display_name: string; avatar_url: null } }[],
}));
vi.mock('@/actions', () => ({ getLedgerCapabilities: h.read, addFriendsToTrip: h.add }));
vi.mock('@/lib/confirmedWebWrites', () => ({
  confirmedWebKey: ['confirmedWebWrites'],
  captureConfirmedWebScope: () => () => true,
  readConfirmedWebWrites: async () => ({}),
  resumeConfirmedWebWrite: vi.fn(),
  confirmWebWrite: h.confirm,
}));
vi.mock('@/lib/productEvents', () => ({ trackProductEvent: vi.fn() }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => h.desktop }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => h.online }));
vi.mock('@/hooks/queries', () => ({
  useCurrentUser: () => ({ data: { id: h.userId, preferred_currency: h.preferred } }),
  useFriends: () => ({
    data: { friends: h.friends },
    isPending: false,
    isError: false,
    isFetching: false,
    fetchStatus: 'idle',
  }),
}));

const key = ['ledgerCapabilities'];
const capabilities = (enabled = true, codes = ['TWD', 'USD', 'JPY', 'AED']) => ({
  ledgerContractVersion: 2 as const,
  moneyScale: 2 as const,
  nonTwdCreationEnabled: enabled,
  supportedBaseCurrencies: codes,
});
const success = (enabled = true, codes?: string[]) => ({
  success: true,
  data: capabilities(enabled, codes),
});
const catalogs = { zh, 'zh-CN': cn, en, jp };
let client: QueryClient;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.clearAllMocks();
  h.userId = 'user-1';
  localStorage.clear();
  h.desktop = true;
  h.preferred = 'TWD';
  h.online = true;
  h.friends = [];
  h.read.mockResolvedValue(success());
  h.add.mockResolvedValue({ success: true });
  h.confirm.mockResolvedValue({ id: '65a000000000000000000001' });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open create</button>
      <CreateTripDialog
        open={open}
        onClose={() => {
          h.close();
          setOpen(false);
        }}
        onSuccess={h.success}
      />
    </>
  );
}
function mount(locale: keyof typeof catalogs = 'en') {
  const ui = () => (
    <NextIntlClientProvider locale={locale} messages={catalogs[locale]} timeZone="Asia/Taipei">
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
  const result = render(ui());
  return { ...result, update: () => result.rerender(ui()) };
}
const name = () => screen.getByRole('textbox', { name: en.trips.create.name });
const field = () => document.getElementById('trip-base')!;
const form = () => document.getElementById('create-trip-form')!;
const create = () => screen.getByRole('button', { name: en.common.create });
const option = (code: string) => screen.getByRole('option', { name: new RegExp(`^${code} `) });
const ready = () =>
  waitFor(() => {
    expect(field()).toBeInTheDocument();
    expect(field()).not.toBeDisabled();
    if (name().getAttribute('value')?.trim()) expect(create()).toBeEnabled();
    else expect(create()).toHaveAccessibleDescription(en.trips.create.enterNameToCreate);
  });
async function choose(code: string) {
  const user = userEvent.setup();
  await user.click(field());
  await user.type(screen.getByRole('combobox', { name: en.currencyPicker.creation.title }), code);
  await user.click(option(code));
  await waitFor(() => expect(field()).toHaveTextContent(code));
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('only uses the preferred currency when explicitly requested, without creating or changing the account', async () => {
  h.preferred = 'USD';
  h.read.mockResolvedValue(success(true, ['USD', 'TWD', 'JPY']));
  const user = userEvent.setup();
  const { update } = mount();
  await ready();
  expect(field()).toHaveTextContent('TWD');
  await user.click(screen.getByRole('button', { name: /Use my display currency.*USD/i }));
  expect(field()).toHaveTextContent('USD');
  expect(field()).toHaveFocus();
  expect(h.confirm).not.toHaveBeenCalled();
  h.preferred = 'JPY';
  update();
  expect(field()).toHaveTextContent('USD');
  await user.type(name(), 'Trip');
  await user.click(create());
  await waitFor(() => expect(h.confirm).toHaveBeenCalledOnce());
  expect(h.confirm.mock.calls[0][1].body).toMatchObject({ name: 'Trip', base_currency: 'USD' });
});

it.each(['', '　  '])(
  'focuses and describes a missing name before queuing a trip (%j)',
  async (value) => {
    mount();
    await ready();
    const user = userEvent.setup();
    if (value) await user.type(name(), value);
    expect(create()).toBeDisabled();
    expect(create()).toHaveAccessibleDescription(en.trips.create.enterNameToCreate);
    expect(document.getElementById('start_date')).toBeVisible();
    expect(document.getElementById('end_date')).toBeVisible();
    fireEvent.invalid(name());
    expect(name()).toHaveFocus();
    expect(name()).toHaveAttribute('aria-invalid', 'true');
    expect(name()).toHaveAccessibleDescription(en.trips.create.nameRequired);
    expect(h.confirm).not.toHaveBeenCalled();
    await user.type(name(), '  Kyoto  ');
    expect(name()).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText(en.trips.create.nameRequired)).toBeNull();
    await user.click(create());
    await waitFor(() => expect(h.confirm).toHaveBeenCalledOnce());
    expect(h.confirm.mock.calls[0][1].body.name).toBe('Kyoto');
  }
);

it.each(Object.entries(catalogs))(
  'explains reversed dates inline in %s, then submits calendar dates',
  async (locale, messages) => {
    mount(locale as keyof typeof catalogs);
    const user = userEvent.setup();
    const t = messages.trips.create;
    const start = screen.getByLabelText(t.startDate);
    const end = screen.getByLabelText(t.endDate);
    const save = screen.getByRole('button', { name: messages.common.create });
    await user.type(screen.getByLabelText(t.name), 'Winter');
    await waitFor(() => expect(save).toBeEnabled());
    await user.type(start, '20270110');
    await user.type(end, '2026/12/31');
    expect(start).toHaveValue('2027/01/10');
    expect(end).toHaveAttribute('aria-invalid', 'true');
    const issue = t.dateOrder.replace('{date}', '2027/01/10');
    expect(end).toHaveAccessibleDescription(issue);
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(issue);
    fireEvent.submit(form());
    expect(h.confirm).not.toHaveBeenCalled();
    fireEvent.change(start, { target: { value: '2026-12-30' } });
    expect(end).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText(/2/, { selector: 'p[role=status]' })).toBeVisible();
    await user.click(save);
    await waitFor(() => expect(h.confirm).toHaveBeenCalledOnce());
    expect(h.confirm.mock.calls[0][1].body).toMatchObject({
      start_date: '2026-12-30',
      end_date: '2026-12-31',
    });
  }
);

it('rejects impossible and ambiguous dates, supports leap days, past dates and clearing either input', async () => {
  mount();
  await ready();
  const user = userEvent.setup();
  await user.type(name(), 'My trip');
  const start = screen.getByLabelText(en.trips.create.startDate);
  const end = screen.getByLabelText(en.trips.create.endDate);
  for (const value of [
    '20250229',
    '01/10/2027',
    '2027/13/10',
    '2027/10/32',
    '2027/01',
    '0000-01-01',
  ]) {
    fireEvent.change(start, { target: { value } });
    fireEvent.blur(start);
    expect(start).toHaveAccessibleDescription(en.trips.create.dateInvalid);
    expect(create()).toBeDisabled();
    fireEvent.submit(form());
  }
  expect(h.confirm).not.toHaveBeenCalled();
  fireEvent.change(start, { target: { value: '2024/2/29' } });
  fireEvent.blur(start);
  expect(start).toHaveValue('2024/02/29');
  fireEvent.change(document.querySelectorAll('input[type=date]')[1], {
    target: { value: '2024-02-29' },
  });
  expect(end).toHaveValue('2024/02/29');
  expect(screen.getByText('1 day, including both dates.')).toBeVisible();
  await user.clear(start);
  await user.click(create());
  await waitFor(() => expect(h.confirm).toHaveBeenCalledOnce());
  expect(h.confirm.mock.calls[0][1].body).toMatchObject({
    start_date: null,
    end_date: '2024-02-29',
  });
});

it('validates edits without hiding the itinerary shift and submits cross-year dates', async () => {
  const submit = vi.fn();
  const trip = {
    id: 'id',
    name: 'Kyoto',
    start_date: '2026-12-30',
    end_date: '2026-12-31',
  } as Trip;
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <EditTripDialog open onClose={vi.fn()} onSubmit={submit} trip={trip} />
    </NextIntlClientProvider>
  );
  const start = screen.getByLabelText(zh.trips.create.startDate);
  const end = screen.getByLabelText(zh.trips.create.endDate);
  const save = screen.getByRole('button', { name: zh.trip.saveEdit });
  expect(start).toHaveValue('2026/12/30');
  fireEvent.change(start, { target: { value: '20270101' } });
  expect(save).toBeDisabled();
  expect(end).toHaveAccessibleDescription('結束日期不可早於開始日期 2027/01/01。');
  fireEvent.submit(document.getElementById('edit-trip-form')!);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(start, { target: { value: '20261231' } });
  fireEvent.change(end, { target: { value: '2027/01/02' } });
  expect(screen.getByText('共 3 天，含出發日和結束日。')).toBeVisible();
  expect(screen.getByText(zh.trip.startDateShiftLater.replace('{days}', '1'))).toBeVisible();
  await userEvent.setup().click(save);
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ start_date: '2026-12-31', end_date: '2027-01-02' })
  );
});

it('lets an editor correct blank names with the same inline error and preserves date-only values', async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const trip = {
    id: 'id',
    name: 'Osaka',
    start_date: '2026-12-31',
    end_date: '2027-01-02',
  } as Trip;
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Taipei">
      <EditTripDialog open onClose={vi.fn()} onSubmit={submit} trip={trip} />
    </NextIntlClientProvider>
  );
  const user = userEvent.setup();
  await user.clear(name());
  const save = screen.getByRole('button', { name: en.trip.saveEdit });
  await user.click(save);
  expect(submit).not.toHaveBeenCalled();
  expect(name()).toHaveFocus();
  expect(name()).toHaveAccessibleDescription(en.trips.create.nameRequired);
  await user.type(name(), ' Osaka winter ');
  await user.click(save);
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Osaka winter',
      start_date: trip.start_date,
      end_date: trip.end_date,
    })
  );
});

it('keeps TWD and editable name while loading, and guards both button and form submission', async () => {
  const pending = deferred<ReturnType<typeof success>>();
  h.read.mockReturnValue(pending.promise);
  mount();
  await userEvent.setup().type(name(), 'Kyoto');
  expect(field()).toHaveTextContent('TWD · New Taiwan Dollar');
  expect(field()).toBeDisabled();
  expect(create()).toBeDisabled();
  expect(screen.getByText(en.currencyPicker.creation.loading)).toBeVisible();
  expect(screen.queryByText(/Currently only/)).toBeNull();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
  await act(async () => pending.resolve(success()));
  await ready();
  expect(name()).toHaveValue('Kyoto');
});

it('a closed gate shows a readonly TWD value, an immutable rule and no useless picker', async () => {
  h.preferred = 'USD';
  h.read.mockResolvedValue(success(false));
  mount();
  await ready();
  expect(field()).toHaveAttribute('role', 'group');
  expect(screen.queryByRole('button', { name: /Use my display currency/i })).toBeNull();
  expect(field()).not.toHaveAttribute('aria-haspopup');
  expect(field()).toHaveTextContent('TWD · New Taiwan Dollar');
  expect(screen.getByText('Currently only TWD · New Taiwan Dollar is available')).toBeVisible();
  expect(screen.getByText(en.currencyPicker.creation.description)).toBeVisible();
  expect(screen.queryByRole('listbox')).toBeNull();
  await userEvent.setup().type(name(), 'Trip');
  await userEvent.setup().click(create());
  await waitFor(() => expect(h.success).toHaveBeenCalledOnce());
  expect(h.confirm.mock.calls[0][1].body.base_currency).toBe('TWD');
});

it('uses backend candidates without an Intl inventory, after name and before optional fields', async () => {
  vi.spyOn(Intl, 'supportedValuesOf').mockImplementation(() => {
    throw new Error('No inventory');
  });
  h.read.mockResolvedValue(success(true, ['BHD', 'USD', 'TWD', 'USD']));
  mount();
  await ready();
  expect(name().compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(field().getAttribute('aria-describedby')).toContain('trip-base-help');
  await userEvent.setup().click(field());
  expect(screen.getAllByRole('option').map((row) => row.textContent?.slice(0, 3))).toEqual([
    'TWD',
    'USD',
    'BHD',
  ]);
  expect(document.getElementById('name')).toBeDisabled();
  expect(document.querySelector('button[form="create-trip-form"]')).toBeDisabled();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
});

it('only a currency change is retained as a draft; clear resets it to TWD', async () => {
  const user = userEvent.setup();
  mount();
  await ready();
  await choose('USD');
  await user.click(screen.getByRole('button', { name: en.common.close }));
  await user.click(screen.getByRole('button', { name: 'Open create' }));
  await ready();
  expect(field()).toHaveTextContent('USD · US Dollar');
  expect(screen.getByText(en.trips.create.draftRetained)).toBeVisible();
  await user.click(screen.getByRole('button', { name: en.trips.create.clearDraft }));
  expect(field()).toHaveTextContent('TWD · New Taiwan Dollar');
  expect(screen.queryByText(en.trips.create.draftRetained)).toBeNull();
});

it('searching then cancelling does not count as a modified draft or close the create form', async () => {
  const user = userEvent.setup();
  mount();
  await ready();
  await user.click(field());
  await user.type(screen.getByRole('combobox', { name: en.currencyPicker.creation.title }), 'usd');
  const picker = screen.getByRole('dialog', { name: en.currencyPicker.creation.title });
  await user.click(within(picker).getByRole('button', { name: en.common.cancel }));
  expect(h.close).not.toHaveBeenCalled();
  await waitFor(() => expect(field()).toHaveFocus());
  await user.click(screen.getByRole('button', { name: en.common.close }));
  await user.click(screen.getByRole('button', { name: 'Open create' }));
  await ready();
  expect(screen.queryByText(en.trips.create.draftRetained)).toBeNull();
  expect(field()).toHaveTextContent('TWD');
});

it('failed capabilities retain input and offer an adjacent retry without permitting a write', async () => {
  h.read.mockResolvedValueOnce({ success: false, error: 'Failed' }).mockResolvedValue(success());
  mount();
  await userEvent.setup().type(name(), 'Retained name');
  await waitFor(() =>
    expect(screen.getByText(en.currencyPicker.creation.unavailable)).toBeVisible()
  );
  expect(create()).toBeDisabled();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole('button', { name: en.common.retry }));
  await ready();
  expect(name()).toHaveValue('Retained name');
  expect(h.read).toHaveBeenCalledTimes(2);
});

it('background refresh preserves selected currency and input, blocks submission and does not steal focus', async () => {
  mount();
  await ready();
  await choose('USD');
  await userEvent.setup().type(name(), 'Trip');
  const pending = deferred<ReturnType<typeof success>>();
  h.read.mockReturnValueOnce(pending.promise);
  await act(async () => {
    void client.invalidateQueries({ queryKey: key });
  });
  await waitFor(() => expect(create()).toBeDisabled());
  expect(field()).toHaveTextContent('USD');
  expect(field()).toBeDisabled();
  expect(name()).toHaveFocus();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
  await act(async () => pending.resolve(success()));
  await ready();
  expect(name()).toHaveValue('Trip');
  expect(field()).toHaveTextContent('USD');
  expect(name()).toHaveFocus();
});

it('background failure retains the last candidates and selected value, but cannot submit stale capabilities', async () => {
  mount();
  await ready();
  await choose('USD');
  h.read.mockResolvedValueOnce({ success: false, error: 'Refresh failed' });
  await act(async () => {
    await client.invalidateQueries({ queryKey: key });
  });
  await waitFor(() => expect(create()).toBeDisabled());
  expect(field()).toHaveTextContent('USD');
  expect(screen.getByText(en.currencyPicker.creation.unavailable)).toBeVisible();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
  await userEvent.setup().click(field());
  expect(option('USD')).toHaveAttribute('aria-selected', 'true');
});

it('revocation does not reset USD and a latest-cache submit guard blocks before React has rerendered', async () => {
  mount();
  await ready();
  await choose('USD');
  await userEvent.setup().type(name(), 'Trip');
  act(() => {
    client.setQueryData(key, capabilities(false));
    fireEvent.submit(form());
  });
  expect(h.confirm).not.toHaveBeenCalled();
  await waitFor(() => expect(field()).toHaveAttribute('aria-invalid', 'true'));
  expect(field()).toHaveTextContent('USD');
  expect(screen.getByRole('alert')).toHaveTextContent('You cannot currently create a trip in USD');
  expect(create()).toBeDisabled();
  await choose('TWD');
  await ready();
  await waitFor(() => expect(field()).toHaveFocus());
  expect(field()).toHaveAttribute('role', 'group');
});

it('an empty capability set never injects TWD as an allowed default', async () => {
  h.read.mockResolvedValue(success(false, []));
  mount();
  await waitFor(() =>
    expect(screen.getByText(en.currencyPicker.creation.unavailable)).toBeVisible()
  );
  expect(field()).toHaveTextContent('TWD');
  expect(field()).toBeDisabled();
  expect(create()).toBeDisabled();
  expect(screen.queryByText(/Currently only/)).toBeNull();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
});

it('a capability update inside the open picker keeps search focus and requires an explicit new selection', async () => {
  mount();
  await ready();
  await choose('USD');
  await userEvent.setup().click(field());
  const input = screen.getByRole('combobox', { name: en.currencyPicker.creation.title });
  expect(input).toHaveFocus();
  act(() => {
    client.setQueryData(key, capabilities(false));
  });
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
  expect(input).toHaveFocus();
  expect(option('TWD')).toHaveAttribute('aria-selected', 'false');
  expect(field()).toHaveTextContent('USD');
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
  await userEvent.setup().click(option('TWD'));
  await ready();
  expect(field()).toHaveTextContent('TWD');
  await waitFor(() => expect(field()).toHaveFocus());
});

it('selecting the existing default closes without creating an unsaved draft', async () => {
  const user = userEvent.setup();
  mount();
  await ready();
  await choose('TWD');
  await user.click(screen.getByRole('button', { name: en.common.close }));
  await user.click(screen.getByRole('button', { name: 'Open create' }));
  await ready();
  expect(screen.queryByText(en.trips.create.draftRetained)).toBeNull();
});

it('offline startup blocks writes, keeps fields editable, and reads capabilities after reconnecting', async () => {
  h.online = false;
  const view = mount();
  await userEvent.setup().type(name(), 'Offline input');
  expect(h.read).not.toHaveBeenCalled();
  expect(create()).toBeDisabled();
  expect(screen.getByText(en.currencyPicker.creation.offline)).toBeVisible();
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
  h.online = true;
  view.update();
  await ready();
  expect(name()).toHaveValue('Offline input');
});

it('the synchronous connectivity guard blocks an offline click before the online hook updates', async () => {
  mount();
  await ready();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  fireEvent.submit(form());
  expect(h.confirm).not.toHaveBeenCalled();
});

it('hands off the committed ID once, preserving the trip name until the sheet closes', async () => {
  const pending = deferred<{ id: string }>();
  h.desktop = false;
  h.confirm.mockReturnValueOnce(pending.promise);
  mount();
  await ready();
  const user = userEvent.setup();
  await user.type(name(), 'Kyoto');
  await user.click(create());
  expect(name()).toHaveValue('Kyoto');
  expect(screen.getByRole('button', { name: en.currencyPicker.creation.creating })).toBeDisabled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(h.success).not.toHaveBeenCalled();
  const receipt = { id: '65a000000000000000000001' };
  await act(async () => pending.resolve(receipt));
  await waitFor(() => expect(h.success).toHaveBeenCalledExactlyOnceWith(receipt));
  expect(h.close).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledBefore(h.success);
  await user.click(screen.getByRole('button', { name: 'Open create' }));
  expect(await screen.findByRole('textbox', { name: en.trips.create.name })).toHaveValue('');
  expect(h.confirm).toHaveBeenCalledOnce();
});

it('synchronous duplicate submissions capture one body and freeze every input until completion', async () => {
  const pending = deferred<{ id: string }>();
  h.confirm.mockReturnValue(pending.promise);
  h.friends = [
    { user: { id: '65a000000000000000000003', display_name: 'Alice', avatar_url: null } },
  ];
  mount();
  await ready();
  await choose('USD');
  const user = userEvent.setup();
  await user.type(name(), 'Original name');
  await user.click(screen.getByRole('button', { name: en.trips.create.moreDetails }));
  await user.type(
    screen.getByRole('textbox', { name: en.trips.create.description }),
    'Original description'
  );
  await user.click(screen.getByRole('checkbox'));
  fireEvent.change(document.getElementById('start_date')!, { target: { value: '2026-10-01' } });
  act(() => {
    fireEvent.submit(form());
    fireEvent.submit(form());
  });
  expect(h.confirm).toHaveBeenCalledOnce();
  expect(name()).toBeDisabled();
  expect(field()).toBeDisabled();
  expect(document.getElementById('description')).toBeDisabled();
  expect(document.getElementById('start_date')).toBeDisabled();
  expect(document.getElementById('end_date')).toBeDisabled();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  expect(screen.getByRole('combobox', { name: en.trips.create.destination })).toBeDisabled();
  expect(screen.getByRole('button', { name: en.currencyPicker.creation.creating })).toBeDisabled();
  fireEvent.change(name(), { target: { value: 'Changed name' } });
  expect(name()).toHaveValue('Original name');
  await user.click(screen.getByRole('button', { name: en.common.close }));
  expect(h.close).not.toHaveBeenCalled();
  expect(h.confirm.mock.calls[0][1].body).toMatchObject({
    base_currency: 'USD',
    name: 'Original name',
    description: 'Original description',
    start_date: '2026-10-01',
    end_date: null,
  });
  expect(h.confirm.mock.calls[0][1].body.client_request_id).toMatch(/^[0-9a-f-]{36}$/);
  await act(async () => pending.resolve({ id: '65a000000000000000000001' }));
  await waitFor(() => expect(h.success).toHaveBeenCalledOnce());
  expect(h.add).toHaveBeenCalledExactlyOnceWith('65a000000000000000000001', {
    friend_ids: ['65a000000000000000000003'],
  });
});

it.each(['cancel', 'Escape'] as const)(
  'narrow %s returns from one sheet without losing name, scroll or chosen value',
  async (action) => {
    h.desktop = false;
    mount();
    await ready();
    const user = userEvent.setup();
    await user.type(name(), 'Keep me');
    const body = form().parentElement!;
    body.scrollTop = 180;
    fireEvent.scroll(body);
    await user.click(field());
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(form().parentElement).toHaveAttribute('hidden');
    expect(form().parentElement).toHaveAttribute('inert');
    expect(screen.queryByRole('button', { name: en.common.create })).toBeNull();
    expect(
      screen
        .getAllByRole('heading', { name: en.currencyPicker.creation.title })
        .some((heading) => heading === document.activeElement)
    ).toBe(true);
    const input = screen.getByRole('combobox');
    expect(input).not.toHaveFocus();
    await user.click(input);
    await user.type(input, 'USD');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('listbox')).toBeVisible();
    expect(h.confirm).not.toHaveBeenCalled();
    if (action === 'cancel')
      await user.click(screen.getByRole('button', { name: en.common.cancel }));
    else await user.keyboard('{Escape}');
    expect(h.close).not.toHaveBeenCalled();
    expect(name()).toHaveValue('Keep me');
    expect(field()).toHaveTextContent('TWD');
    expect(body.scrollTop).toBe(180);
    await waitFor(() => expect(field()).toHaveFocus());
  }
);

it('narrow selection closes on the first click and changing breakpoints preserves form and selected currency', async () => {
  h.desktop = false;
  const view = mount();
  await ready();
  await userEvent.setup().type(name(), 'Responsive');
  await choose('USD');
  expect(screen.queryByRole('listbox')).toBeNull();
  await waitFor(() => expect(field()).toHaveFocus());
  await userEvent.setup().click(field());
  h.desktop = true;
  view.update();
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: en.currencyPicker.creation.title })).toHaveFocus()
  );
  await userEvent.setup().keyboard('{Escape}');
  expect(name()).toHaveValue('Responsive');
  expect(field()).toHaveTextContent('USD');
  h.desktop = false;
  view.update();
  expect(name()).toHaveValue('Responsive');
  expect(field()).toHaveTextContent('USD');
});

it.each(Object.entries(catalogs))(
  'uses the %s creation rules and passes automated accessibility checks',
  async (locale, messages) => {
    h.read.mockResolvedValue(success(false));
    mount(locale as keyof typeof catalogs);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: messages.common.create })
      ).toHaveAccessibleDescription(messages.trips.create.enterNameToCreate)
    );
    expect(field()).toHaveTextContent(`TWD · ${messages.currencyPicker.names.TWD}`);
    expect(screen.getByText(messages.currencyPicker.creation.description)).toBeVisible();
    await expectNoSeriousAxeViolations(document.body);
  }
);

it('uses the last created ledger on this device, never a cancelled choice or another account', async () => {
  const user = userEvent.setup();
  const first = mount();
  await ready();
  await choose('USD');
  await user.type(name(), 'Boston');
  await user.click(create());
  await waitFor(() => expect(h.success).toHaveBeenCalledOnce());
  first.unmount();
  const next = mount();
  await ready();
  expect(field()).toHaveTextContent('USD');
  await choose('JPY');
  next.unmount();
  const another = mount();
  await ready();
  expect(field()).toHaveTextContent('USD');
  another.unmount();
  h.userId = 'user-2';
  const switched = mount();
  await ready();
  expect(field()).toHaveTextContent('TWD');
  switched.unmount();
  h.userId = 'user-1';
  h.read.mockResolvedValue(success(false));
  mount();
  await ready();
  expect(field()).toHaveTextContent('TWD');
});
