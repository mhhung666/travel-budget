import { z } from 'zod';
import { dateSchema, idSchema } from '@travel-budget/contracts';
import { dayDiff, MAX_ITINERARY_DAY_NUMBER } from '@/lib/itineraryDayTarget';
import { withLedgerV2 } from '@/lib/ledger';
import { dbConnect } from '@/lib/mongodb';
import { TripWriteError } from '@/lib/tripWriteTransaction';
import { getItinerary, getMyBudget, listTrips } from './reads';
import { budgetDraftTool, proposalSchema, statusSchema } from './budgetDrafts';
import { itineraryDraftTool, itineraryStatusSchema } from './itineraryDrafts';
import type { AfterResponse } from '@/lib/expenseCreate';
import { itineraryProposalSchema, itineraryWriteSchema } from './itineraryProposal';
import {
  memberDraftTool,
  memberDraftId,
  memberStatusSchema,
  virtualProposal,
  renameProposal,
} from './memberDrafts';
import { itineraryEditsSchema } from './itineraryEdits';
import { ledgerDraftTool } from './ledgerDrafts';
import {
  expenseProposal,
  repaymentProposal,
  ledgerStatusSchema,
  ledgerDraftId,
} from './ledgerProposal';
import { expenseUpdateProposal, expenseDeleteProposal } from './expenseChanges';
import {
  getExpense,
  listMembers,
  settlement,
  listExpenses,
  expenseListSchema,
} from './ledgerReads';
import { hasScope, isOAuthGrant, type ReadGrant } from './access';

const directTools = {
  set_my_budget: 'propose_my_budget',
  update_itinerary: 'propose_itinerary',
  edit_itinerary: 'propose_itinerary_edits',
  create_expense: 'propose_expense',
  update_expense: 'propose_expense_update',
  delete_expense: 'propose_expense_delete',
  record_repayment: 'propose_repayment',
  create_virtual_member: 'propose_virtual_member',
  rename_virtual_member: 'propose_rename_member',
} as const;

const editInstructions =
  'Admin only. Read get_itinerary first. One entry per affected date, including move destinations. Use expectedDay null with dayTitle for new days. Update only supplied fields. toDate moves an activity with its tickets. A text location replaces the map pin. Notes are write-only. order is the complete final ID list for a day without additions, in chronological order (ties or untimed items may swap). Delete requires itinerary:delete and removes associated tickets. Reuse requestId only for identical retries.';
const changeInstructions =
  'Use get_expense revision as expectedRevision and ledger.baseCurrency. Retry only with identical input and requestId.';
const updateInstructions =
  'Use basic for description, category or date only, preserving all shares. Use split for full replacement including payer, metadata, original amount, currency, exchangeRate (base units per original unit) and split.values aligned with memberIds in original units, percentages or weights. Never guess rates or allocations. ' +
  changeInstructions;
const deleteInstructions =
  'Requires expenses:delete. Removes the expense, associated comments and receipt links. ' +
  changeInstructions;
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
  get_expense: {
    scope: 'expenses:edit',
    schema: z.strictObject({ tripId: idSchema, expenseId: idSchema.toLowerCase() }),
    description:
      'Read one shared expense by ID from list_expenses before editing or deleting. Returns revision, members, originalAmount in original currency, amount and shareAmount in ledger currency. Never infer the split mode from rounded shares.',
  },
  propose_expense_update: {
    scope: 'expenses:edit',
    schema: expenseUpdateProposal,
    description:
      'Propose changes to one expense. Show reviewUrl for Web confirmation. ' + updateInstructions,
  },
  propose_expense_delete: {
    scope: 'expenses:delete',
    schema: expenseDeleteProposal,
    description:
      'Propose deleting one expense. Show reviewUrl for Web confirmation. ' + deleteInstructions,
  },
  update_expense: {
    scope: 'expenses:write',
    schema: expenseUpdateProposal,
    description:
      'Immediately update one expense without Web review only on explicit user instructions. ' +
      updateInstructions,
  },
  delete_expense: {
    scope: 'expenses:write',
    schema: expenseDeleteProposal,
    description:
      'Immediately delete one expense without Web review only on explicit user instructions identifying this expense. ' +
      deleteInstructions,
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
  set_my_budget: {
    scope: 'budget:write',
    schema: proposalSchema,
    description:
      'Writes immediately without Web review. Use only on explicit user instructions. Set my personal budget total or categories using the revision and currency from get_my_budget. Retry only with identical input and requestId.',
  },
  update_itinerary: {
    scope: 'itinerary:write',
    schema: itineraryWriteSchema,
    description:
      'Writes immediately without Web review. Use only on explicit user instructions. Admin only. Append activities or reschedule one activity on one date using get_itinerary dates and revisions. For overlaps use propose_itinerary. Retry only with identical input and requestId.',
  },
  create_expense: {
    scope: 'expenses:write',
    schema: expenseProposal,
    description:
      'Writes immediately without Web review. Use only on explicit user instructions. Add one shared expense using list_members revision. Amount and split amounts are in original currency. exchangeRate is ledger units per original unit. Never guess a rate or a member. Retry only with identical input and requestId.',
  },
  record_repayment: {
    scope: 'repayment:write',
    schema: repaymentProposal,
    description:
      'Writes immediately without Web review. Use only on explicit user instructions. Record an already completed repayment in ledger currency using get_settlement revision. No money is transferred. Retry only with identical input and requestId.',
  },
  create_virtual_member: {
    scope: 'members:write',
    schema: virtualProposal,
    description:
      'Writes immediately without Web review. Use only on explicit user instructions. Admin only. Add a virtual trip member. Check duplicates and use the revision from list_members. Refresh the roster after writing. Retry only with identical input and requestId.',
  },
  rename_virtual_member: {
    scope: 'members:write',
    schema: renameProposal,
    description:
      'Writes immediately without Web review. Use only on explicit user instructions. Admin only. Rename a virtual member using memberId and revision from list_members. Resolve ambiguous names first. Refresh the roster after writing. Retry only with identical input and requestId.',
  },
  propose_itinerary_edits: {
    scope: 'itinerary:edit',
    schema: itineraryEditsSchema,
    description:
      'Propose one atomic batch of itinerary edits. Show reviewUrl for Web confirmation. ' +
      editInstructions,
  },
  edit_itinerary: {
    scope: 'itinerary:write',
    schema: itineraryEditsSchema,
    description:
      'Immediately apply all edits together without Web review, only on explicit user instructions. Use propose_itinerary_edits if times overlap. ' +
      editInstructions,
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
      ([name, { scope }]) =>
        !scope ||
        grant.trips.some(({ scopes }) => {
          if (scope === 'budget:read' || scope === 'itinerary:read') return scopes.includes(scope);
          if (!isOAuthGrant(grant)) return false;
          if (name === 'update_expense' && !hasScope(scopes, 'expenses:edit')) return false;
          if (name === 'delete_expense' && !hasScope(scopes, 'expenses:delete')) return false;
          if (name === 'edit_itinerary' && !hasScope(scopes, 'itinerary:edit')) return false;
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
        readOnlyHint: !name.startsWith('propose_') && !Object.hasOwn(directTools, name),
        destructiveHint: Object.hasOwn(directTools, name),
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
    RATE_LIMITED: 'Too many requests. Try again later.',
    WRITE_FAILED:
      'Unable to verify the write. Retry only with the same request ID and unchanged input.',
    ITINERARY_OVERLAP: 'Conflicting times. Use a draft for Web review or choose another time.',
    REQUEST_EXPIRED: 'Request expired. Check the latest data before starting a new request.',
    DRAFT_FAILED:
      'Unable to process the draft. Retry with the same request ID and unchanged input.',
    READ_FAILED: 'Unable to read trip data. Retry the request.',
    TRIP_START_DATE_REQUIRED: 'Set the trip start date before filtering by calendar dates.',
    TRIP_DATES_CHANGED: 'Refresh the trip dates and prepare a new draft.',
    DATE_OUTSIDE_TRIP: 'Choose dates within the trip.',
    END_DATE_REQUIRED: 'Specify the end day offset explicitly for an earlier end time.',
    INVALID_TIME: 'Provide a start time before specifying an end time or offset.',
    ACTIVITY_LIMIT: 'The itinerary day would exceed its activity limit.',
    INVALID_ORDER:
      'Keep timed activities chronological. Change times to move them, or reorder equal-time or untimed activities.',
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

export async function callTool(
  grant: ReadGrant,
  name: string,
  args: unknown,
  afterResponse?: AfterResponse
) {
  const direct = Object.hasOwn(directTools, name);
  const action = direct ? directTools[name as keyof typeof directTools] : name;

  if (
    action === 'propose_virtual_member' ||
    action === 'propose_rename_member' ||
    action === 'propose_expense_update' ||
    action === 'propose_expense_delete' ||
    action === 'propose_expense' ||
    action === 'propose_repayment' ||
    action === 'propose_my_budget' ||
    action === 'propose_itinerary' ||
    action === 'propose_itinerary_edits' ||
    action === 'get_draft_status'
  ) {
    if (!isOAuthGrant(grant)) return null;
    try {
      const data = await withLedgerV2(async () => {
        const db = (await dbConnect()).connection.db!;
        if (
          action === 'propose_virtual_member' ||
          action === 'propose_rename_member' ||
          (action === 'get_draft_status' && memberStatusSchema.safeParse(args).success)
        )
          return memberDraftTool(db, grant, action, args, direct);
        if (
          action === 'propose_expense_update' ||
          action === 'propose_expense_delete' ||
          action === 'propose_expense' ||
          action === 'propose_repayment' ||
          (action === 'get_draft_status' && ledgerStatusSchema.safeParse(args).success)
        )
          return ledgerDraftTool(db, grant, action, args, direct, afterResponse);
        if (
          action === 'propose_itinerary' ||
          action === 'propose_itinerary_edits' ||
          (action === 'get_draft_status' && itineraryStatusSchema.safeParse(args).success)
        )
          return itineraryDraftTool(db, grant, action, args, direct);
        return budgetDraftTool(db, grant, action, args, direct);
      });
      if ('error' in data && data.error) return toolError(data.error);
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    } catch (error) {
      return toolError(
        error instanceof TripWriteError &&
          (error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND')
          ? 'NOT_FOUND'
          : direct
            ? 'WRITE_FAILED'
            : 'DRAFT_FAILED'
      );
    }
  }
  if (
    name !== 'list_members' &&
    name !== 'get_settlement' &&
    name !== 'get_expense' &&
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
      if (name === 'get_expense' && 'expenseId' in input.data)
        return (
          (await getExpense(db, grant.actorId, tripId, input.data.expenseId)) ?? {
            error: 'NOT_FOUND',
          }
        );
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
