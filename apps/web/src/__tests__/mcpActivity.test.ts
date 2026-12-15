// @vitest-environment node
import { expect, it, vi } from 'vitest';
import type { mongo } from 'mongoose';
import { recentActivity } from '@/lib/mcp/activity';

it('limits activity to active owner grants, reads metadata only and sorts individual itinerary decisions', async () => {
  const ref = { tripId: 'ski', grantId: 'connection' };
  const stored: Record<string, object[]> = {
    mcptripdrafts: [
      { ...ref, _id: 'trip', kind: 'trip-create', status: 'applied', decidedAt: new Date(5) },
    ],
    mcpbudgetdrafts: [
      {
        ...ref,
        _id: 'budget',
        direct: true,
        status: 'applied',
        decidedAt: new Date(2),
        proposal: { setTotal: 123456 },
      },
    ],
    mcpitinerarydrafts: [
      {
        ...ref,
        _id: 'days',
        rows: [
          { date: '2027-01-01', status: 'pending' },
          { date: '2027-01-02', status: 'discarded', decidedAt: new Date(3) },
          { date: '2027-01-03', status: 'conflict', decidedAt: new Date(1) },
        ],
      },
    ],
    mcpmemberdrafts: [{ ...ref, _id: 'member', status: 'applied', decidedAt: new Date(4) }],
    mcpledgerdrafts: Array.from({ length: 20 }, (_, i) => ({
      ...ref,
      _id: 'ledger' + i,
      kind: 'expenses',
      decidedAt: new Date(-i),
      status: 'applied',
    })),
  };
  const collection = vi.fn((name: string) => ({
    find(filter: object, options: { projection: object }) {
      expect(filter).toMatchObject({
        actorId: 'actor',
        grantId: { $in: ['connection'] },
        purgeAt: { $gt: expect.any(Date) },
      });
      expect(JSON.stringify(options.projection)).not.toMatch(/proposal|members|before|original/);
      return {
        sort: () => ({
          limit: (n: number) => ({ toArray: () => (stored[name] ?? []).slice(0, n) }),
        }),
      };
    },
  }));
  const db = { collection } as unknown as mongo.Db;
  expect(await recentActivity(db, 'actor', [])).toEqual([]);
  expect(collection).not.toHaveBeenCalled();
  const history = await recentActivity(db, 'actor', ['connection']);
  expect(history).toHaveLength(20);
  expect(history.filter((item) => item.direct).map((item) => item.feature)).toEqual(['budget']);
  expect(history.slice(0, 6).map((r) => [r.feature, r.status, r.date])).toEqual([
    ['tripCreate', 'applied', undefined],
    ['members', 'applied', undefined],
    ['itinerary', 'discarded', '2027-01-02'],
    ['budget', 'applied', undefined],
    ['itinerary', 'conflict', '2027-01-03'],
    ['expenses', 'applied', undefined],
  ]);
  expect(JSON.stringify(history)).not.toContain('123456');
});

it('filters the grant, trip and feature before limiting the results, without reading audit values', async () => {
  const find = vi.fn(() => ({
    sort: () => ({
      limit: (n: number) => ({
        toArray: () =>
          Array.from({ length: n }, (_, i) => ({
            _id: 'e' + i,
            grantId: 'active',
            tripId: 'ski',
            status: 'applied',
            kind: 'expenses',
            requiredScopes: ['expenses:edit', 'expenses:attach'],
            decidedAt: new Date(1000 - i),
          })),
      }),
    }),
  }));
  const collection = vi.fn(() => ({ find }));
  const db = { collection } as unknown as mongo.Db;
  const items = await recentActivity(db, 'actor', ['active'], {
    feature: 'expenseReceipts',
    tripId: 'ski',
    page: 2,
  });
  expect(collection).toHaveBeenCalledTimes(1);
  expect(collection).toHaveBeenCalledWith('mcpledgerdrafts');
  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({
      actorId: 'actor',
      grantId: { $in: ['active'] },
      tripId: 'ski',
      requiredScopes: 'expenses:attach',
      requiredScope: 'expenses:edit',
    }),
    expect.anything()
  );
  expect(JSON.stringify(find.mock.calls)).not.toContain('audit');
  expect(items[0]).toMatchObject({ id: 'e20', feature: 'expenseReceipts' });
  expect(items).toHaveLength(21);
});
