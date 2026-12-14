import { ledgerLabels } from './permissions';
import type { mongo } from 'mongoose';

const sources = ['budget', 'itinerary', 'ledger', 'member', 'trip'] as const;
type Decision = { status: 'applied' | 'conflict' | 'discarded'; decidedAt: Date };
type HistoryRow = {
  _id: string;
  grantId: string;
  tripId: string | null;
  direct?: boolean;
  requiredScope?: string;
  requiredScopes?: string[];
  kind?: 'expenses' | 'repayment' | 'trip-create' | 'trip-settings';
  rows?: (Partial<Decision> & { date: string })[];
} & Partial<Decision>;

function activityFeature(source: (typeof sources)[number], row: HistoryRow) {
  if (source === 'member') return 'members';
  if (source === 'trip') return row.kind === 'trip-create' ? 'tripCreate' : 'tripSettings';
  if (source === 'ledger') {
    if (row.kind !== 'expenses' && row.kind !== 'repayment') return null;
    return ledgerLabels(row.kind, row.requiredScopes ?? row.requiredScope).feature;
  }
  return source;
}

const limit = 20;

// Only read outcome metadata. No proposed amounts, participant names or private itinerary fields.
export async function recentActivity(db: mongo.Db, actorId: string, grantIds: string[]) {
  if (!grantIds.length) return [];
  const groups = await Promise.all(
    sources.map(async (source) => {
      const field = source === 'itinerary' ? 'rows.decidedAt' : 'decidedAt';
      const rows = await db
        .collection<HistoryRow>('mcp' + source + 'drafts')
        .find(
          {
            actorId,
            grantId: { $in: grantIds },
            [field]: { $exists: true },
            purgeAt: { $gt: new Date() },
          },
          {
            projection: {
              grantId: 1,
              tripId: 1,
              direct: 1,
              kind: 1,
              requiredScope: 1,
              requiredScopes: 1,
              status: 1,
              decidedAt: 1,
              'rows.status': 1,
              'rows.decidedAt': 1,
              'rows.date': 1,
            },
          }
        )
        .sort({ [field]: -1 })
        .limit(limit)
        .toArray();
      return rows.flatMap((row) => {
        const feature = activityFeature(source, row);
        const decisions =
          source === 'itinerary'
            ? (row.rows ?? [])
            : [{ status: row.status, decidedAt: row.decidedAt, date: undefined }];
        return decisions.flatMap(({ status, decidedAt, date }) => {
          if (
            !feature ||
            !decidedAt ||
            !status ||
            !['applied', 'conflict', 'discarded'].includes(status)
          )
            return [];
          return [
            {
              key: row._id + (date ?? ''),
              grantId: row.grantId,
              tripId: row.tripId,
              direct: row.direct === true,
              feature,
              status,
              decidedAt,
              date,
            },
          ];
        });
      });
    })
  );
  return groups
    .flat()
    .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime())
    .slice(0, limit);
}
