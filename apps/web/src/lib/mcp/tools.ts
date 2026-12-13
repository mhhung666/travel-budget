import { z } from 'zod';
import { dateSchema, idSchema } from '@travel-budget/contracts';
import { dayDiff, MAX_ITINERARY_DAY_NUMBER } from '@/lib/itineraryDayTarget';
import { withLedgerV2 } from '@/lib/ledger';
import { dbConnect } from '@/lib/mongodb';
import { TripWriteError } from '@/lib/tripWriteTransaction';
import { getItinerary, getMyBudget, listTrips } from './reads';
import { budgetDraftTool, proposalSchema, statusSchema } from './budgetDrafts';
import { itineraryDraftTool, itineraryStatusSchema } from './itineraryDrafts';
import { itineraryProposalSchema } from './itineraryProposal';
import { isOAuthGrant, type ReadGrant } from './access';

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
  propose_my_budget: {
    scope: 'budget:draft',
    description:
      'Propose positive changes to my personal budget using the currency and revision from get_my_budget. Supply setTotal or setCategories. Reuse requestId only for identical retries. Show the reviewUrl to the user. Only Web confirmation changes the budget.',
    schema: proposalSchema,
  },
  propose_itinerary: {
    scope: 'itinerary:draft',
    description:
      'Propose itinerary drafts for the authorizing admin. Read trip dates and revisions with get_itinerary first. One operation per date. Append to a versioned day or set expectedDay null and dayTitle for a new date. Reschedule replaces the times of one activity on its original date. Explicitly specify cross-day offsets. Return reviewUrl. Each day requires separate Web confirmation.',
    schema: itineraryProposalSchema,
  },
  get_draft_status: {
    scope: 'either',
    description:
      'Check an itinerary or budget draft for this trip and connection. Report each date separately. Only applied means committed.',
    schema: statusSchema.extend({
      draftId: z.union([statusSchema.shape.draftId, itineraryStatusSchema.shape.draftId]),
    }),
  },
} as const;
export function listTools(grant: ReadGrant) {
  return Object.entries(tools)
    .filter(
      ([, { scope }]) =>
        !scope ||
        grant.trips.some(({ scopes }) => {
          if (scope === 'budget:read' || scope === 'itinerary:read') return scopes.includes(scope);
          if (!isOAuthGrant(grant)) return false;
          const budget = scopes.includes('budget:read') && scopes.includes('budget:draft');
          const itinerary = scopes.includes('itinerary:read') && scopes.includes('itinerary:draft');
          return scope === 'either'
            ? budget || itinerary
            : scope === 'budget:draft'
              ? budget
              : itinerary;
        })
    )
    .map(([name, tool]) => ({
      name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.schema),
      annotations: {
        readOnlyHint: !name.startsWith('propose_'),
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
  if (name === 'propose_my_budget' || name === 'propose_itinerary' || name === 'get_draft_status') {
    if (!isOAuthGrant(grant)) return null;
    try {
      const data = await withLedgerV2(async () => {
        const db = (await dbConnect()).connection.db!;
        if (
          name === 'propose_itinerary' ||
          (name === 'get_draft_status' && itineraryStatusSchema.safeParse(args).success)
        )
          return itineraryDraftTool(db, grant, name, args);
        return budgetDraftTool(db, grant, name, args);
      });
      if ('error' in data && data.error) return toolError(data.error);
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    } catch (error) {
      return toolError(error instanceof TripWriteError ? 'NOT_FOUND' : 'DRAFT_FAILED');
    }
  }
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
