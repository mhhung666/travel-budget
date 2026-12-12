import { z } from 'zod';
import { dateSchema, idSchema } from '@travel-budget/contracts';
import { dayDiff, MAX_ITINERARY_DAY_NUMBER } from '@/lib/itineraryDayTarget';
import { withLedgerV2 } from '@/lib/ledger';
import { dbConnect } from '@/lib/mongodb';
import { TripWriteError } from '@/lib/tripWriteTransaction';
import { getItinerary, getMyBudget, listTrips } from './reads';
import type { ReadGrant } from './localGrant';

const tools = {
  list_trips: {
    scope: null,
    description:
      'List granted trips with current membership, dates, ledger currency and read scopes.',
    schema: z.strictObject({}),
  },
  get_itinerary: {
    scope: 'itinerary:read',
    description:
      'Read up to 14 itinerary days ordered by activity start day. Optional from and to are inclusive local dates (max 14 days). Continue with nextAfterDay as afterDay.',
    schema: z
      .strictObject({
        tripId: idSchema,
        from: dateSchema.optional(),
        to: dateSchema.optional(),
        afterDay: z.number().int().min(0).max(MAX_ITINERARY_DAY_NUMBER).optional(),
      })
      .refine(
        ({ from, to }) => (!from && !to) || (!!from && !!to && from <= to && dayDiff(from, to) < 14)
      ),
  },
  get_my_budget: {
    scope: 'budget:read',
    description:
      'Read only my personal budget and share of spending in the trip ledger currency. Null means unset.',
    schema: z.strictObject({ tripId: idSchema }),
  },
} as const;
export function listTools(grant: ReadGrant) {
  return Object.entries(tools)
    .filter(([, { scope }]) => !scope || grant.trips.some((t) => t.scopes.includes(scope)))
    .map(([name, tool]) => ({
      name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.schema),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    }));
}

function toolError(text: string) {
  return { isError: true, content: [{ type: 'text', text }] };
}

export async function callTool(grant: ReadGrant, name: string, args: unknown) {
  if (name !== 'list_trips' && name !== 'get_itinerary' && name !== 'get_my_budget') return null;
  const input = tools[name].schema.safeParse(args);
  if (!input.success) return toolError('INVALID_ARGUMENTS');
  try {
    const data = await withLedgerV2(async () => {
      if (name === 'list_trips') return listTrips((await dbConnect()).connection.db!, grant);
      if (!('tripId' in input.data)) return { error: 'INVALID_ARGUMENTS' };
      const tripId = input.data.tripId.toLowerCase();
      const scope = tools[name].scope;
      if (!grant.trips.some((t) => t.tripId === tripId && t.scopes.includes(scope)))
        return { error: 'NOT_FOUND' };
      const db = (await dbConnect()).connection.db!;
      return name === 'get_itinerary'
        ? getItinerary(db, grant.actorId, { ...input.data, tripId })
        : getMyBudget(db, grant.actorId, tripId);
    });
    if ('error' in data && data.error) return toolError(data.error);
    const text = JSON.stringify(data);
    if (Buffer.byteLength(text) > 256 * 1024) return toolError('RESULT_TOO_LARGE');
    return { structuredContent: data, content: [{ type: 'text', text }] };
  } catch (error) {
    return toolError(error instanceof TripWriteError ? 'NOT_FOUND' : 'READ_FAILED');
  }
}
