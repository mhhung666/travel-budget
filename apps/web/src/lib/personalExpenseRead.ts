import { Types } from 'mongoose';
import { Expense } from '@/models';
import { splitMemberFilter } from './statsExpenseQuery';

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
