import type { ExtraScope, MutationKind } from './access';
import { ledgerLabels } from './permissions';
import type { mongo } from 'mongoose';

export const sources = [
  'budget',
  'itinerary',
  'ledger',
  'member',
  'trip',
  'checklist',
  'note',
] as const;
type Decision = { status: 'applied' | 'conflict' | 'discarded'; decidedAt: Date };
export type HistoryRow = {
  restoredAt?: Date;
  _id: string;
  grantId: string;
  tripId: string | null;
  direct?: boolean;
  requiredScope?: ExtraScope;
  requiredScopes?: ExtraScope[];
  kind?: 'expenses' | 'repayment' | 'trip-create' | 'trip-settings';
  rows?: (Partial<Decision> & { date: string; restoredAt?: Date })[];
} & Partial<Decision>;

export function activityKind(
  source: (typeof sources)[number],
  row: HistoryRow
): MutationKind | null {
  switch (source) {
    case 'ledger':
      return row.kind === 'expenses' || row.kind === 'repayment' ? row.kind : null;
    case 'trip':
      return row.kind === 'trip-create' || row.kind === 'trip-settings' ? row.kind : null;
    case 'member':
      return 'members';
    case 'checklist':
      return 'checklists';
    case 'note':
      return 'notes';
    default:
      return source;
  }
}

export function activityFeature(source: (typeof sources)[number], row: HistoryRow) {
  if (source === 'member') return 'members';
  if (source === 'checklist') return 'checklists';
  if (source === 'note') return 'notes';
  if (source === 'trip') return row.kind === 'trip-create' ? 'tripCreate' : 'tripSettings';
  if (source === 'ledger') {
    if (row.kind !== 'expenses' && row.kind !== 'repayment') return null;
    return ledgerLabels(row.kind, row.requiredScopes ?? row.requiredScope).feature;
  }
  return source;
}

export const activityFeatures = [
  'budget',
  'members',
  'itinerary',
  'checklists',
  'notes',
  'expenses',
  'expenseUpdate',
  'expenseReceipts',
  'expenseDelete',
  'repayment',
  'tripCreate',
  'tripSettings',
] as const;
export type ActivityFeature = (typeof activityFeatures)[number];
export const pageSize = 20;
type Filters = { tripId?: string; feature?: ActivityFeature; page?: number };
function featureMatch(
  source: (typeof sources)[number],
  feature?: ActivityFeature
): mongo.Filter<HistoryRow> | null {
  if (!feature) return {};
  if (source === 'trip') {
    if (feature === 'tripCreate') return { kind: 'trip-create' };
    if (feature === 'tripSettings') return { kind: 'trip-settings' };
  }
  if (source === 'ledger') {
    switch (feature) {
      case 'repayment':
        return { kind: 'repayment' };
      case 'expenses':
        return { kind: 'expenses', requiredScope: { $exists: false } };
      case 'expenseDelete':
        return { kind: 'expenses', requiredScope: 'expenses:delete' };
      case 'expenseUpdate':
        return {
          kind: 'expenses',
          requiredScope: 'expenses:edit',
          requiredScopes: { $ne: 'expenses:attach' },
        };
      case 'expenseReceipts':
        return {
          kind: 'expenses',
          requiredScope: 'expenses:edit',
          requiredScopes: 'expenses:attach',
        };
    }
  }
  const sourceFeature =
    source === 'member'
      ? 'members'
      : source === 'checklist'
        ? 'checklists'
        : source === 'note'
          ? 'notes'
          : source;
  return sourceFeature === feature ? {} : null;
}

// Only read outcome metadata. No proposed amounts, participant names or private itinerary fields.
export async function recentActivity(
  db: mongo.Db,
  actorId: string,
  grantIds: string[],
  filters?: Filters
) {
  if (!grantIds.length) return [];
  const offset = ((filters?.page ?? 1) - 1) * pageSize;
  const limit = offset + pageSize + (filters ? 1 : 0);
  const groups = await Promise.all(
    sources.map(async (source) => {
      const match = featureMatch(source, filters?.feature);
      if (!match) return [];
      const field = source === 'itinerary' ? 'rows.decidedAt' : 'decidedAt';
      const rows = await db
        .collection<HistoryRow>('mcp' + source + 'drafts')
        .find(
          {
            actorId,
            ...match,
            ...(filters?.tripId && { tripId: filters.tripId }),
            grantId: { $in: grantIds },
            [field]: { $exists: true },
            purgeAt: { $gt: new Date() },
          },
          {
            projection: {
              grantId: 1,
              tripId: 1,
              direct: 1,
              restoredAt: 1,
              kind: 1,
              requiredScope: 1,
              requiredScopes: 1,
              status: 1,
              decidedAt: 1,
              'rows.status': 1,
              'rows.decidedAt': 1,
              'rows.date': 1,
              'rows.restoredAt': 1,
            },
          }
        )
        .sort({ [field]: -1, _id: 1 })
        .limit(limit)
        .toArray();
      return rows.flatMap((row) => {
        const feature = activityFeature(source, row);
        const decisions =
          source === 'itinerary'
            ? (row.rows ?? [])
            : [
                {
                  status: row.status,
                  decidedAt: row.decidedAt,
                  date: undefined,
                  restoredAt: row.restoredAt,
                },
              ];
        return decisions.flatMap(({ status, decidedAt, date, restoredAt }) => {
          if (
            !feature ||
            !decidedAt ||
            !status ||
            !['applied', 'conflict', 'discarded'].includes(status)
          )
            return [];
          return [
            {
              source,
              kind: activityKind(source, row),
              extra: row.requiredScopes ?? row.requiredScope,
              id: row._id,
              restoredAt: restoredAt ?? row.restoredAt,
              key: source + row._id + (date ?? ''),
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
    .slice(offset, limit);
}
