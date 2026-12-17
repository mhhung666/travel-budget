import { Types } from 'mongoose';
import { Expense, Trip } from '@/models';
import { LedgerError } from './ledger';
import { splitMemberFilter } from './statsExpenseQuery';

export function personalMembership(actor: string) {
  return { 'members.user': actor, expenseDeliveryDeleting: { $ne: true } };
}

/** Rates may take seconds to arrive. Discard an obsolete projection before returning any rows. */
export async function verifyPersonalMembership(actor: string, tripIds: Types.ObjectId[]) {
  if (!tripIds.length) return;
  const count = await Trip.countDocuments({ _id: { $in: tripIds }, ...personalMembership(actor) });
  if (count !== tripIds.length) throw new LedgerError('RESOURCE_CHANGED');
}

/** Current membership must already have been verified for each trip.
 * An aggregation preserves the indexed string alternative for imported splits.
 * Mongoose find() would cast both IDs in the $in expression to ObjectId.
 */
export function personalExpenseRows<T>(
  actor: string,
  trips: Types.ObjectId[],
  projection: Record<string, 1>,
  options: { date?: { $gte?: Date; $lte?: Date }; expenseId?: string } = {}
) {
  return Expense.aggregate<T>([
    {
      $match: {
        trip: { $in: trips },
        'splits.user': splitMemberFilter(actor),
        ...(options.expenseId ? { _id: new Types.ObjectId(options.expenseId) } : {}),
        ...(options.date ? { date: options.date } : {}),
      },
    },
    { $project: projection },
  ]).exec();
}
