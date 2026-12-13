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
import {
  memberDraftTool,
  memberDraftId,
  memberStatusSchema,
  virtualProposal,
  renameProposal,
} from './memberDrafts';
import { ledgerDraftTool } from './ledgerDrafts';
import {
  expenseProposal,
  repaymentProposal,
  ledgerStatusSchema,
  ledgerDraftId,
} from './ledgerProposal';
import { listMembers, settlement, listExpenses, expenseListSchema } from './ledgerReads';
import { hasScope, isOAuthGrant, type ReadGrant } from './access';

const tools = {
  list_trips: {
    scope: null,
    description:
      'List granted trips with current membership role, dates, ledger currency and granted scopes.',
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
  list_members: {
    scope: 'members:read',
    description:
      'List current trip members, including virtual people, my identity (isMe), ledger currency and roster revision for expense and virtual member proposals. Resolve ambiguous names before proposing.',
    schema: z.strictObject({ tripId: idSchema }),
  },
  list_expenses: {
    scope: 'expenses:read',
    description:
      'List shared expenses, payers and splits, newest first. Optional inclusive dates and filters. Pass nextCursor as cursor with identical filters. Totals cover all matching expenses in ledger currency.',
    schema: expenseListSchema,
  },
  get_settlement: {
    scope: 'settlement:read',
    description:
      'Read shared ledger balances, suggested transfers and revision for propose_repayment. Positive balance means money to receive. A suggestion is not a completed payment.',
    schema: z.strictObject({ tripId: idSchema }),
  },
  propose_expense: {
    scope: 'expenses:draft',
    description:
      'Propose one expense. Use list_members revision as expectedRevision. amount is original currency, exchangeRate is base units per original unit (1 for same currency). Never guess a rate. split.values align with memberIds, in original units, percentages or weights. Reuse requestId only for identical retries. Show reviewUrl for Web confirmation.',
    schema: expenseProposal,
  },
  propose_repayment: {
    scope: 'repayment:draft',
    description:
      'Propose recording a repayment already made, in ledger currency. Use get_settlement revision as expectedRevision. No money is transferred. Reuse requestId only for identical retries. Show reviewUrl for Web confirmation.',
    schema: repaymentProposal,
  },
  propose_virtual_member: {
    scope: 'members:draft',
    description:
      'Propose adding one virtual trip member for splitting expenses. Check list_members for duplicates and use its revision as expectedRevision. Show reviewUrl to the authorizing admin. After Web confirmation, refresh list_members before another proposal. Reuse requestId only for identical retries.',
    schema: virtualProposal,
  },
  propose_rename_member: {
    scope: 'members:draft',
    description:
      'Propose a new displayName for one virtual member only. Use the memberId and expectedRevision from list_members. Clarify ambiguous names. Show reviewUrl to the authorizing admin. After Web confirmation, refresh list_members. Reuse requestId only for identical retries.',
    schema: renameProposal,
  },
  get_draft_status: {
    scope: 'either',
    description:
      'Check an itinerary, budget, expense, repayment or virtual member draft for this trip and connection. Report each date separately. Only applied means committed.',
    schema: statusSchema.extend({
      draftId: z.union([
        statusSchema.shape.draftId,
        itineraryStatusSchema.shape.draftId,
        ledgerDraftId,
        memberDraftId,
      ]),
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
          return scope === 'either'
            ? scopes.some((s) => s.endsWith(':draft') && hasScope(scopes, s))
            : hasScope(scopes, scope);
        })
    )
    .map(([name, tool]) => ({
      name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.schema, { io: 'input' }),
      annotations: {
        readOnlyHint: !name.startsWith('propose_'),
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    }));
}

function toolError(text: string) {
  const messages: Record<string, string> = {
    NOT_FOUND: 'Resource not found or not available to this connection.',
    INVALID_ARGUMENTS: 'Check the tool inputs, member IDs, dates and amounts.',
    RESOURCE_CHANGED: 'Read the latest data and start a new request.',
    SETTLEMENT_CHANGED: 'Read the current settlement before proposing another repayment.',
    REQUEST_ID_REUSED: 'Use the same request ID only with the original arguments.',
    LEDGER_CURRENCY_MISMATCH: 'Read the current ledger currency before proposing changes.',
    RATE_LIMITED: 'Too many proposals. Try again later.',
    DRAFT_FAILED:
      'Unable to process the draft. Retry with the same request ID and unchanged input.',
    READ_FAILED: 'Unable to read trip data. Retry the request.',
    TRIP_START_DATE_REQUIRED: 'Set the trip start date before filtering by calendar dates.',
    TRIP_DATES_CHANGED: 'Refresh the trip dates and prepare a new draft.',
    DATE_OUTSIDE_TRIP: 'Choose dates within the trip.',
    END_DATE_REQUIRED: 'Specify the end day offset explicitly for an earlier end time.',
    INVALID_TIME: 'Provide a start time before specifying an end time or offset.',
    ACTIVITY_LIMIT: 'The itinerary day would exceed its activity limit.',
    NO_CHANGES: 'The proposed values are unchanged.',
    RESULT_TOO_LARGE: 'Narrow the date range or search filters.',
  };
  return {
    isError: true,
    content: [{ type: 'text', text }],
    structuredContent: {
      error: text,
      message:
        messages[text] ?? 'The request failed. Check the tool arguments and current trip data.',
    },
  };
}

export async function callTool(grant: ReadGrant, name: string, args: unknown) {
  if (
    name === 'propose_virtual_member' ||
    name === 'propose_rename_member' ||
    name === 'propose_expense' ||
    name === 'propose_repayment' ||
    name === 'propose_my_budget' ||
    name === 'propose_itinerary' ||
    name === 'get_draft_status'
  ) {
    if (!isOAuthGrant(grant)) return null;
    try {
      const data = await withLedgerV2(async () => {
        const db = (await dbConnect()).connection.db!;
        if (
          name === 'propose_virtual_member' ||
          name === 'propose_rename_member' ||
          (name === 'get_draft_status' && memberStatusSchema.safeParse(args).success)
        )
          return memberDraftTool(db, grant, name, args);
        if (
          name === 'propose_expense' ||
          name === 'propose_repayment' ||
          (name === 'get_draft_status' && ledgerStatusSchema.safeParse(args).success)
        )
          return ledgerDraftTool(db, grant, name, args);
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
  if (
    name !== 'list_members' &&
    name !== 'get_settlement' &&
    name !== 'list_expenses' &&
    name !== 'list_trips' &&
    name !== 'get_itinerary' &&
    name !== 'get_my_budget'
  )
    return null;
  const input = tools[name].schema.safeParse(args);
  if (!input.success) return toolError('INVALID_ARGUMENTS');
  try {
    const data = await withLedgerV2(async () => {
      if (name === 'list_trips') return listTrips((await dbConnect()).connection.db!, grant);
      if (!('tripId' in input.data)) return { error: 'INVALID_ARGUMENTS' };
      const tripId = input.data.tripId.toLowerCase();
      const scope = tools[name].scope;
      if (
        (scope !== 'itinerary:read' && scope !== 'budget:read' && !isOAuthGrant(grant)) ||
        !grant.trips.some((t) => t.tripId === tripId && hasScope(t.scopes, scope))
      )
        return { error: 'NOT_FOUND' };
      const db = (await dbConnect()).connection.db!;
      if (name === 'list_members') return listMembers(db, grant.actorId, tripId);
      if (name === 'get_settlement') return settlement(db, grant.actorId, tripId);
      if (name === 'list_expenses') return listExpenses(db, grant.actorId, tripId, input.data);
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
