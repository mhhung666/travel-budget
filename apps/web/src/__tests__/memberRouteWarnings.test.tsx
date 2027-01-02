import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import zh from '@/i18n/messages/zh.json';
import { MemberRouteWarnings } from '@/components/map/MemberRouteWarnings';
import { RouteWarnings } from '@/components/map/RouteWarnings';
import { tripKeys } from '@/hooks/queries/keys';
import type { ItineraryRoute, RouteIssue } from '@/lib/places/routeTypes';

vi.unmock('next-intl');
const setIgnored = vi.hoisted(() => vi.fn());
vi.mock('@/actions/map.actions', () => ({ setRouteIssueIgnored: setIgnored }));

const tripId = 'a'.repeat(24);
const key = tripKeys.mapRoute(tripId);
const first: RouteIssue = {
  day: 2,
  title: '還車',
  kind: 'endpoints',
  fingerprint: 'b'.repeat(64),
  ignored: false,
};
const second: RouteIssue = {
  day: 2,
  title: '回程',
  kind: 'offset',
  fingerprint: 'c'.repeat(64),
  ignored: false,
};
const original: ItineraryRoute = {
  legs: [],
  stays: [],
  issues: [first, second],
  hasTransport: true,
};
const dismissed = { ...original, issues: [{ ...first, ignored: true }, second] };

function mount(offline = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const refresh = vi.fn(async () => original);
  function Panel() {
    const { data } = useQuery({ queryKey: key, queryFn: refresh, initialData: original });
    return <MemberRouteWarnings issues={data.issues} tripId={tripId} offline={offline} />;
  }
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
        <Panel />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { client, refresh };
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('dismisses and restores one reminder by keyboard, keeping focus and the other warning', async () => {
  const user = userEvent.setup();
  const { client } = mount();
  setIgnored
    .mockResolvedValueOnce({ success: true, data: dismissed })
    .mockResolvedValueOnce({ success: true, data: original });
  const button = () => screen.getByRole('button', { name: /不需補.*還車/ });
  button().focus();
  await user.keyboard('{Enter}');
  const summary = await screen.findByText('已略過 1 筆');
  expect(summary).toHaveFocus();
  expect(setIgnored).toHaveBeenCalledWith({
    tripId,
    fingerprint: first.fingerprint,
    ignored: true,
  });
  expect(within(screen.getByRole('note')).queryByText(/還車/)).toBeNull();
  expect(screen.getByRole('button', { name: /不需補.*回程/ })).toBeEnabled();
  await user.click(summary);
  await user.click(screen.getByRole('button', { name: /恢復提示.*還車/ }));
  await waitFor(() => expect(button()).toHaveFocus());
  expect(screen.queryByText('已略過 1 筆')).toBeNull();
  expect(setIgnored).toHaveBeenLastCalledWith({
    tripId,
    fingerprint: first.fingerprint,
    ignored: false,
  });
  expect(client.getQueryData(key)).toEqual(original);
});

it('does not queue offline changes or hide the details in an assistant review', async () => {
  const user = userEvent.setup();
  mount(true);
  const button = screen.getByRole('button', { name: /不需補.*還車/ });
  expect(button).toBeDisabled();
  await user.click(button);
  expect(setIgnored).not.toHaveBeenCalled();
  expect(screen.getByText(/連線後才能略過/)).toBeVisible();
  cleanup();
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <RouteWarnings issues={dismissed.issues} />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(/還車/)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

it('keeps a disputed movement visible and identifies the endpoint that needs review', () => {
  const issue: RouteIssue = {
    kind: 'conflict',
    title: '大阪回程',
    day: 5,
    from: { name: 'Kansai', names: { zh: '關西國際機場' }, code: 'KIX' },
    to: { name: '桃園', names: {}, code: 'TPE' },
    alternativeFrom: { name: '大阪國際機場', names: {}, code: 'ITM' },
  };
  render(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
      <RouteWarnings issues={[issue]} />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(/大阪回程.*暫不畫線/)).toBeVisible();
  expect(screen.getByText('關西國際機場 (KIX) → 桃園 (TPE)')).toBeVisible();
  expect(screen.getByText(/出發地.*大阪國際機場 \(ITM\)/)).toBeVisible();
  expect(screen.queryByText(/目的地/)).toBeNull();
});

it('refreshes stale warnings without automatically resending an unknown result', async () => {
  const user = userEvent.setup();
  const { refresh } = mount();
  setIgnored
    .mockResolvedValueOnce({ success: false, code: 'CONFLICT' })
    .mockRejectedValueOnce(new Error('offline'));
  const button = screen.getByRole('button', { name: /不需補.*還車/ });
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('行程已變更');
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('無法確認是否已儲存');
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(setIgnored).toHaveBeenCalledTimes(2);
  expect(button).toBeVisible();
});
