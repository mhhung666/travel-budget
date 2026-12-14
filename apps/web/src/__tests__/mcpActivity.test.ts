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
        sort: () => ({ limit: (n: number) => ({ toArray: () => stored[name].slice(0, n) }) }),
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
