import { expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { PendingReceipts } from './PendingReceipts';
const h = vi.hoisted(() => ({
  values: [] as unknown[],
  i: 0,
  focus: () => () => {},
  user: 'a',
  denied: new Set<string>(),
  push: vi.fn(),
  list: vi.fn(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const i = h.i++;
    if (!(i in h.values)) h.values[i] = initial;
    return [
      h.values[i],
      (v: unknown) => {
        h.values[i] = v;
      },
    ];
  },
  useCallback: (fn: unknown) => fn,
}));
vi.mock('expo-router', () => ({
  router: { push: h.push },
  useFocusEffect: (fn: typeof h.focus) => {
    h.focus = fn;
  },
}));
vi.mock('@/components/ui', () => ({
  Action: 'Action',
  DetailRow: 'DetailRow',
  Notice: 'Notice',
  Section: 'Section',
}));
vi.mock('@/i18n/useMessages', () => ({
  useMessages: () => ({ receipts: 'receipt', receiptPending: 'pending' }),
}));
vi.mock('@/features/localDrafts/provider', () => ({
  useDraftCatalog: () => ({
    catalog: {
      isVisible: (_scope: unknown, tripId: string) => !h.denied.has(tripId),
    },
  }),
}));
vi.mock('@/features/tripEntry/provider', () => ({
  useTripEntry: () => ({ scope: { environment: 'test', accountId: h.user } }),
}));
vi.mock('@/storage/receiptWriteDatabase', () => ({
  openReceiptWriteStore: async () => ({ list: h.list }),
}));
function nodes(value: ReactNode): ReactElement<{ children?: ReactNode; onPress?: () => void }>[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!isValidElement(value)) return [];
  const n = value as ReactElement<{ children?: ReactNode; onPress?: () => void }>;
  return [n, ...nodes(n.props.children)];
}
function actions() {
  h.i = 0;
  return nodes(PendingReceipts()).filter((n) => n.props.onPress);
}
it('hides old account and revoked-trip recovery links immediately, including late presses', async () => {
  h.user = 'a';
  h.denied.clear();
  h.push.mockClear();
  h.list.mockResolvedValue([
    { tripId: 'trip-a', expenseId: 'expense-a', input: { client_request_id: 'uuid-a' } },
    { tripId: 'trip-b', expenseId: 'expense-b', input: { client_request_id: 'uuid-b' } },
  ]);
  actions();
  h.focus();
  await new Promise((r) => setTimeout(r, 0));
  const rendered = actions();
  expect(rendered).toHaveLength(2);

  // Revoking trip-a hides it immediately on re-render and blocks stale button presses:
  h.denied.add('trip-a');
  rendered[0].props.onPress?.();
  expect(h.push).not.toHaveBeenCalled();
  expect(actions()).toHaveLength(1);
  actions()[0].props.onPress?.();
  expect(h.push).toHaveBeenCalledOnce();

  h.user = 'b';
  expect(actions()).toHaveLength(0);
});
