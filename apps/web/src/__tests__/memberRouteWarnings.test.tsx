import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import zh from '@/i18n/messages/zh.json';
import { MemberRouteWarnings } from '@/components/map/MemberRouteWarnings';
import { RouteWarnings } from '@/components/map/RouteWarnings';
import { RoutePanel } from '@/components/map/RoutePanel';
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

it('orders unresolved legs with confirmed moves, keeping counts, gap notices and permissions separate', async () => {
  const client = new QueryClient();
  const user = userEvent.setup();
  const endpoint = (code: string) => ({
    name: code,
    names: {},
    id: 'iata:' + code,
    type: 'airport' as const,
    countryCode: 'JP',
    lat: 34,
    lon: 135,
  });
  const leg = {
    from: endpoint('TPE'),
    to: endpoint('KIX'),
    id: '1-1',
    day: 1,
    title: 'Morning',
    mode: 'flight' as const,
    endDayOffset: 0,
  };
  const conflict: RouteIssue = {
    kind: 'conflict',
    day: 1,
    title: '大阪轉機',
    from: endpoint('KIX'),
    to: endpoint('HND'),
    alternativeFrom: endpoint('ITM'),
    pendingLeg: { index: 1, time: '12:40', endTime: '01:20', endDayOffset: 1, mode: 'flight' },
    fingerprint: first.fingerprint,
    ignored: false,
  };
  const route = {
    ...original,
    startDate: '2026-12-31',
    issues: [conflict, second],
    legs: [leg, { ...leg, id: '1-3', title: 'Evening' }],
  };
  function Panel() {
    const { data } = useQuery<ItineraryRoute>({
      queryKey: key,
      queryFn: async () => route,
      initialData: route,
      staleTime: Infinity,
    });
    return (
      <RoutePanel
        tripId={tripId}
        route={data}
        filtered={false}
        error={false}
        offline={false}
        retry={vi.fn()}
        onSelect={vi.fn()}
      />
    );
  }
  const { container } = render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Taipei">
        <Panel />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  expect(screen.getByText('查看 2 段移動')).toBeVisible();
  expect(screen.getByText('1 段待核對')).toBeVisible();
  const rows = [...container.querySelectorAll('ol > li')];
  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveTextContent('Morning');
  expect(rows[1]).toHaveTextContent('待核對 · 航班');
  expect(rows[1]).toHaveTextContent('2026-12-31 12:40 → 第 2 天 · 2027-01-01 01:20');
  expect(rows[1]).toHaveTextContent('KIX → HND');
  expect(rows[1]).toHaveTextContent('出發地另記為「ITM」');
  expect(rows[2]).toHaveTextContent('Evening');
  expect(container.querySelectorAll('[data-leg]')).toHaveLength(2);
  expect(screen.getAllByText(/大阪轉機/)).toHaveLength(1);
  expect(screen.getByText(/回程/)).toBeVisible();
  const ignored = { ...route, issues: [{ ...conflict, ignored: true }, second] };
  setIgnored
    .mockResolvedValueOnce({ success: true, data: ignored })
    .mockResolvedValueOnce({ success: true, data: route });
  await user.click(screen.getByRole('button', { name: /不需補.*大阪轉機/ }));
  await user.click(await screen.findByText('已略過 1 筆'));
  expect(container.querySelectorAll('ol > li')).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: /恢復提示.*大阪轉機/ }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /不需補.*大阪轉機/ })).toHaveFocus()
  );
  client.setQueryData(key, {
    ...original,
    issues: [{ ...conflict, pendingLeg: { ...conflict.pendingLeg, index: 0 } }],
  });
  await waitFor(() => expect(screen.queryByText(/查看 .* 段移動/)).toBeNull());
  expect(screen.getByText(/大阪轉機/)).toBeVisible();
  expect(container.querySelectorAll('ol > li')).toHaveLength(1);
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
