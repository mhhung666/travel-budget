import { unlinkActivityExpenses } from '@/lib/activityExpenses';
import { mongo } from 'mongoose';
import { assertBlobsAvailable, retireUnreferencedBlobs } from '@/lib/blobReferences';
import { TripWriteError, type TripTransactionOptions } from '@/lib/tripWriteTransaction';
import type { LeanActivity } from '@/lib/itineraryRead';
import type { ItineraryEdits, PlannedDay } from './itineraryEdits';

const keys = (activities: LeanActivity[]) =>
  activities.flatMap((a) => (a.attachments ?? []).map((file) => file.key));

// Called only after re-planning from the complete, transaction-local source documents.
// The MCP request row is the receipt. No success or partial state survives an abort.
export async function writeEdits(
  db: mongo.Db,
  actorId: string,
  input: ItineraryEdits,
  plan: { days: PlannedDay[]; removed: LeanActivity[]; detachedKeys: string[] },
  parent: { startDate?: Date; endDate?: Date },
  session: mongo.ClientSession,
  options: () => TripTransactionOptions
) {
  if (!session.inTransaction()) throw new TripWriteError('FORBIDDEN');
  const trip = new mongo.ObjectId(input.tripId);
  await assertBlobsAvailable(db, session, keys(plan.days.flatMap((d) => d.activities)), options);
  for (const { source, edit, activities, changed } of plan.days) {
    if (!changed) continue;
    if (!source) {
      const { createItineraryDayAtomically } = await import('@/lib/itineraryDayCreation');
      await createItineraryDayAtomically(
        db,
        input.tripId,
        actorId,
        {
          title: edit.dayTitle!,
          content: '',
          location: null,
          activities,
          target: {
            date: edit.date,
            expected_start_date: input.expectedStartDate,
            expected_end_date: input.expectedEndDate,
          },
        },
        { session, parent, options, cleanupKeys: [] }
      );
      continue;
    }
    const updated = await db.collection('itinerarydays').updateOne(
      {
        _id: new mongo.ObjectId(source._id.toString()),
        trip,
        dayNumber: source.dayNumber,
        revision: source.revision,
      },
      {
        $set: { activities, ...(edit.dayTitle ? { title: edit.dayTitle } : {}) },
        $inc: { revision: 1 },
        $max: {
          updatedAt: new Date(Math.max(Date.now(), (source.updatedAt?.getTime() ?? 0) + 1)),
        },
      },
      options()
    );
    if (!updated.matchedCount) throw new TripWriteError('CONFLICT');
  }
  await unlinkActivityExpenses(
    db,
    input.tripId,
    plan.removed.map((a) => a._id.toString()),
    options()
  );
  // Cron cleans only blobs that have no remaining references after every move.
  await retireUnreferencedBlobs(
    db,
    session,
    input.tripId,
    [...keys(plan.removed), ...plan.detachedKeys],
    options
  );
}
