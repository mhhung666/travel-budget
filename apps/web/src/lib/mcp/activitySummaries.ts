import type { mongo } from 'mongoose';
import { dateSchema } from '@travel-budget/contracts';
import { coversMutation, mutationScope, requiresAdmin, scopeList } from './access';
import { pageSize, sources, type recentActivity } from './activity';
import { oauthConfig } from './oauth/config';
import type { connections } from './oauth/grants';

type Row = Awaited<ReturnType<typeof recentActivity>>[number];
type Grant = Awaited<ReturnType<typeof connections>>[number];
export type ActivitySummary = { title?: string; amount?: number; currency?: string; count: number };

// Select only approved display fields from the actual changes, never the
// proposal, rollback payload, participant labels or content of private notes.
const fields = {
  trip: ['name'],
  itinerary: ['dayTitle', 'activity', 'dayPlace'],
  ledger: ['description', 'amount', 'payment'],
  budget: ['total'],
  checklist: ['checklistTitle'],
  member: [],
  note: [],
} as const;

type Projected = {
  count: number;
  values: { value: unknown; currency?: string }[];
};
function projection(source: Row['source'], date?: string) {
  const path = date ? '$auditByDate.' + date : '$audit';
  const changes = { $ifNull: [path + '.changes', []] };
  return {
    count: { $size: changes },
    values: {
      $map: {
        input: { $filter: { input: changes, cond: { $in: ['$$this.field', fields[source]] } } },
        in: { value: { $ifNull: ['$$this.after', '$$this.before'] }, currency: '$$this.unit' },
      },
    },
  };
}

function summarize({ count, values }: Projected): ActivitySummary {
  const title = values.find((item) => typeof item.value === 'string')?.value;
  const money = values.find((item) => typeof item.value === 'number' && item.currency);
  return {
    count,
    ...(typeof title === 'string' && { title: Array.from(title.trim()).slice(0, 120).join('') }),
    ...(typeof money?.value === 'number' && { amount: money.value, currency: money.currency }),
  };
}

/** Web only. The session, active connections and live memberships are the same
 * ones loaded for this page. Batch just the visible page, once per source. */
export async function activitySummaries(
  db: mongo.Db,
  actorId: string,
  grants: Grant[],
  trips: { id: string; isAdmin: boolean }[],
  rows: Row[]
) {
  const result = new Map<string, ActivitySummary>();
  const config = oauthConfig();
  if (!config) return result;
  const authorized = rows.slice(0, pageSize).flatMap((row) => {
    const { kind, status, tripId, date, direct, grantId } = row;
    if (!kind || status !== 'applied' || !tripId) return [];
    if (row.source === 'itinerary' ? !dateSchema.safeParse(date).success : date !== undefined)
      return [];
    const grant = grants.find((g) => g._id === grantId);
    const member = trips.find((trip) => trip.id === tripId);
    if (
      !member ||
      !grant ||
      grant.resource !== config.resource ||
      grant.expiresAt.getTime() <= Date.now() ||
      !config.clients.some(
        (c) => c.id === grant.clientId && c.redirectUris.includes(grant.redirectUri)
      ) ||
      (grant.allTripScopes !== undefined &&
        (!scopeList.safeParse(grant.allTripScopes).success ||
          grant.allTripScopes.some((s) => !grant.scope?.split(' ').includes(s)))) ||
      (!member.isAdmin && (kind === 'trip-create' || requiresAdmin(mutationScope(kind, direct)))) ||
      !coversMutation(grant, kind, row, row.extra)
    )
      return [];
    return [
      {
        row,
        filter: {
          _id: row.id,
          grantId,
          clientId: grant.clientId,
          tripId,
          ...(date ? { rows: { $elemMatch: { date, status } } } : { status }),
        },
      },
    ];
  });
  await Promise.all(
    sources.map(async (source) => {
      const group = authorized.filter(({ row }) => row.source === source);
      if (!group.length) return;
      const select = Object.fromEntries(
        group.map(({ row }) => [row.date ?? 'summary', projection(source, row.date)])
      );
      const records = await db
        .collection<{ _id: string }>('mcp' + source + 'drafts')
        .find<{ _id: string } & Record<string, Projected>>(
          { actorId, purgeAt: { $gt: new Date() }, $or: group.map((item) => item.filter) },
          { projection: select }
        )
        .toArray();
      for (const { row } of group) {
        const data = records.find((record) => record._id === row.id)?.[row.date ?? 'summary'];
        if (data?.count) result.set(row.key, summarize(data));
      }
    })
  );
  return result;
}
