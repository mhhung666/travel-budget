import { randomUUID } from 'node:crypto';
import {
  expenseCategories,
  idSchema,
  isCentShare,
  MAX_EXPENSE_AMOUNT,
  MAX_EXPENSE_MEMBERS,
  MAX_EXPENSE_DESCRIPTION,
  type ActivityLink,
  type TravelTime,
  type BudgetFields,
  type ExpenseEditContext,
} from '@travel-budget/contracts';
import { isSupportedCurrency } from '@/constants/currencies';
import { isCalendarDate } from '@/lib/itineraryDayTarget';
import { roundMoney } from '@/lib/money';
import type { LeanActivity, LeanDay } from '@/lib/itineraryRead';
import { dayAreaLabel } from './itineraryPlaces';
import type { PlannedDay } from './itineraryEdits';
import type { DayProposal } from './itineraryProposal';
import type { LinkedActivity } from './ledgerDrafts';
import type { LedgerProposal } from './expenseChanges';
import { expensePreview, type Participant } from './ledgerProposal';

type Value = string | number | null;
export type ActivityChange = {
  field:
    | 'total'
    | 'categoryBudget'
    | 'name'
    | 'description'
    | 'startDate'
    | 'endDate'
    | 'destination'
    | 'currency'
    | 'activity'
    | 'noteChanged'
    | 'confirmationChanged'
    | 'ticketsChanged'
    | 'pinChanged'
    | 'pinRemoved'
    | 'payerChanged'
    | 'dayTitle'
    | 'dayPlace'
    | 'amount'
    | 'payer'
    | 'shares'
    | 'date'
    | 'category'
    | 'payment'
    | 'receipts'
    | 'itineraryDays'
    | 'checklistTitle'
    | 'checklistItem'
    | 'noteText'
    | 'notePinned'
    | 'originalAmount'
    | 'rate';
  summaryOnly?: true;
  before: Value;
  after: Value;
  label?: string;
  unit?: string;
  beforeType?: string;
  afterType?: string;
  beforeTravelTime?: TravelTime;
  afterTravelTime?: TravelTime;
};
export type ItineraryUndoActivity = {
  activityId: string;
  activityRevision: number;
  previous: {
    title?: string;
    type?: LeanActivity['type'];
    locationName?: string;
    location?: LeanActivity['location'];
    fromLocation?: LeanActivity['fromLocation'];
    note?: string;
    travelTime?: TravelTime | null;
    time?: string | null;
    endTime?: string | null;
    endDayOffset?: number | null;
  };
};
export type ExpenseUndoPayload =
  | {
      mode: 'basic';
      previous: {
        description?: string;
        category?: string;
        date?: string;
        itineraryDayIds?: string[];
        itineraryActivity?: ActivityLink | null;
      };
    }
  | {
      mode: 'split';
      previous: {
        description: string;
        category: string;
        date: string;
        payerId: string;
        amount: number;
        originalAmount: number;
        currency: string;
        exchangeRate: number;
        splits: { userId: string; shareAmount: number }[];
        itineraryDayIds?: string[];
        itineraryActivity?: ActivityLink | null;
      };
    };
type Inverse =
  | { kind: 'budget'; currency: string; previous: BudgetFields | null }
  | { kind: 'member'; memberId: string; previous: string }
  | { kind: 'trip'; previous: { name?: string; description?: string } }
  | {
      kind: 'itinerary';
      mode: 'reschedule';
      dayId: string;
      dayRevision: number;
      activityId: string;
      activityRevision: number;
      previous: {
        time: string | null;
        endTime: string | null;
        endDayOffset: number | null;
      };
    }
  | {
      kind: 'itinerary';
      mode: 'day-edits';
      dayId: string;
      dayRevision: number;
      previousDayTitle?: string;
      previousDayLocation?: LeanDay['location'];
      activities: ItineraryUndoActivity[];
    }
  | ({
      kind: 'ledger';
      expenseId: string;
      baseCurrency: string;
    } & ExpenseUndoPayload);

export type Audit = {
  changes: ActivityChange[];
  undo?: Inverse & { requestId: string; revision: string };
  undoBlockedReason?: 'incomplete';
};

// Keep private inverse values separate from the owner-visible change summary.
// Never reconstruct a reviewed write from the original assistant proposal.
export function auditChanges(
  changes: ActivityChange[],
  inverse?: Inverse,
  revision?: string,
  undoBlockedReason?: 'incomplete'
): Audit {
  const delta = changes.filter(
    (c) =>
      c.summaryOnly ||
      c.before !== c.after ||
      c.beforeType !== c.afterType ||
      c.beforeTravelTime?.mode !== c.afterTravelTime?.mode ||
      c.beforeTravelTime?.minutes !== c.afterTravelTime?.minutes
  );
  return {
    changes: delta,
    ...(delta.length && inverse && revision
      ? { undo: { ...inverse, requestId: randomUUID(), revision } }
      : delta.length && undoBlockedReason
        ? { undoBlockedReason }
        : {}),
  };
}

type Clock = { time?: string | null; endTime?: string | null; endDayOffset?: number | null };
function activityText(
  a: Clock & {
    title: string;
    locationName?: string | null;
    type?: string;
    attachments?: unknown[];
    uploadIds?: string[];
  }
) {
  const count = a.attachments?.length ?? a.uploadIds?.length ?? 0;
  const end = a.endTime && a.endTime + (a.endDayOffset ? ' (+' + a.endDayOffset + ')' : '');
  return [
    [a.time, end].filter(Boolean).join('–'),
    a.title,
    a.locationName,
    count ? '📎 ' + count : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function pinChanged(label?: string): ActivityChange {
  return { field: 'pinChanged', summaryOnly: true, label, before: null, after: null };
}

export function dayChanges(
  day: DayProposal,
  original?: Clock & { title: string },
  rescheduleUndo?: {
    dayId: string;
    dayRevision: number;
    activityId: string;
    activityRevision: number;
    previous: { time: string | null; endTime: string | null; endDayOffset: number | null };
  }
) {
  const changes: ActivityChange[] = [];
  if (day.kind === 'append') {
    if (day.dayTitle) changes.push({ field: 'dayTitle', before: null, after: day.dayTitle });
    for (const a of day.activities) {
      changes.push({
        field: 'activity',
        before: null,
        after: activityText(a),
        afterType: a.type,
        ...(a.travelTime && { afterTravelTime: a.travelTime }),
      });
      if (a.place) changes.push(pinChanged(a.title));
      if (a.confirmationCode)
        changes.push({
          field: 'confirmationChanged',
          summaryOnly: true,
          label: a.title,
          before: null,
          after: null,
        });
    }
    return auditChanges(changes);
  }
  if (original) {
    changes.push({
      field: 'activity',
      before: activityText(original),
      after: activityText({ ...day, title: original.title }),
    });
  }
  return auditChanges(
    changes,
    rescheduleUndo ? { kind: 'itinerary', mode: 'reschedule', ...rescheduleUndo } : undefined,
    rescheduleUndo ? String(rescheduleUndo.activityRevision) : undefined
  );
}

export function batchChanges(day: PlannedDay, allowUndo = false) {
  const changes: ActivityChange[] = [];
  if (day.edit.dayTitle)
    changes.push({
      field: 'dayTitle',
      before: day.source?.title ?? null,
      after: day.edit.dayTitle,
    });
  if (day.location !== undefined)
    changes.push({
      field: 'dayPlace',
      before: dayAreaLabel(day.source?.location),
      after: dayAreaLabel(day.location),
    });
  const prior = day.source?.activities ?? [];
  const describe = (list: typeof prior) =>
    new Map(
      list.map((a, i) => [
        a._id.toString(),
        {
          text: (day.edit.order ? i + 1 + '. ' : '') + activityText(a),
          type: a.type,
          travelTime: a.travelTime,
        },
      ])
    );
  const prev = describe(prior);
  const next = describe(day.activities);
  for (const id of new Set([...prev.keys(), ...next.keys()])) {
    changes.push({
      field: 'activity',
      before: prev.get(id)?.text ?? null,
      after: next.get(id)?.text ?? null,
      beforeType: prev.get(id)?.type,
      afterType: next.get(id)?.type,
      ...(prev.get(id)?.travelTime && { beforeTravelTime: prev.get(id)?.travelTime }),
      ...(next.get(id)?.travelTime && { afterTravelTime: next.get(id)?.travelTime }),
    });
  }
  // Replacing one ticket with another may leave the attachment count unchanged.
  // The history shows what changed without including booking codes or file handles.
  for (const change of day.edit.changes) {
    if (change.kind === 'delete') continue;
    const source =
      change.kind === 'update'
        ? prior.find((a) => a._id.toString() === change.activityId)
        : undefined;
    const label = change.title ?? source?.title;
    if (change.place) changes.push(pinChanged(label));
    if (
      change.confirmationCode !== undefined &&
      change.confirmationCode !== source?.confirmationCode
    )
      changes.push({
        field: 'confirmationChanged',
        summaryOnly: true,
        label,
        before: null,
        after: null,
      });
    if (
      change.kind === 'update' &&
      (change.removeAttachmentIds?.length || change.uploadIds?.length || change.ticketDetails)
    )
      changes.push({
        field: 'ticketsChanged',
        summaryOnly: true,
        label,
        before: null,
        after: null,
      });
  }
  // A note edit or clearing a pin can leave all displayed activity text unchanged.
  // Record the event without exposing either private value in the history response.
  const afterById = new Map(day.activities.map((a) => [a._id.toString(), a]));
  for (const source of prior) {
    const after = afterById.get(source._id.toString());
    if (!after) continue;
    if ((source.note ?? '') !== (after.note ?? ''))
      changes.push({
        field: 'noteChanged',
        summaryOnly: true,
        label: after.title,
        before: null,
        after: null,
      });
    if ((source.location && !after.location) || (source.fromLocation && !after.fromLocation))
      changes.push({
        field: 'pinRemoved',
        summaryOnly: true,
        label: after.title,
        before: null,
        after: null,
      });
  }
  const canUndoDay =
    allowUndo &&
    day.changed &&
    !!day.source &&
    !day.edit.order &&
    prior.length === day.activities.length &&
    prior.every((a, i) => a._id.toString() === day.activities[i]._id.toString()) &&
    day.edit.changes.every(
      (c) =>
        c.kind === 'update' &&
        !c.toDate &&
        !c.uploadIds?.length &&
        !c.removeAttachmentIds?.length &&
        c.confirmationCode === undefined
    );
  if (!canUndoDay) return auditChanges(changes);

  const sourceById = new Map(prior.map((a) => [a._id.toString(), a]));
  const activities: ItineraryUndoActivity[] = [];
  for (const item of day.edit.changes) {
    if (item.kind !== 'update') continue;
    const source = sourceById.get(item.activityId);
    if (!source) return auditChanges(changes);
    const previous: ItineraryUndoActivity['previous'] = {};
    if (item.title !== undefined) previous.title = source.title;
    if (item.type !== undefined) previous.type = source.type;
    if (item.locationName !== undefined || item.place !== undefined) {
      previous.locationName = source.locationName ?? '';
      previous.location = source.location ?? null;
    }
    if (
      item.locationName !== undefined ||
      item.place !== undefined ||
      (item.type !== undefined && source.fromLocation)
    )
      previous.fromLocation = source.fromLocation ?? null;
    if (item.note !== undefined) previous.note = source.note ?? '';
    if (item.travelTime !== undefined) previous.travelTime = source.travelTime ?? null;
    if (item.time !== undefined) previous.time = source.time ?? null;
    if (item.endTime !== undefined) previous.endTime = source.endTime ?? null;
    if (item.endDayOffset !== undefined) previous.endDayOffset = source.endDayOffset ?? null;
    activities.push({
      activityId: item.activityId,
      activityRevision: source.revision + 1,
      previous,
    });
  }
  const previousDayTitle =
    day.edit.dayTitle && day.edit.dayTitle !== day.source!.title
      ? (day.source!.title ?? '')
      : undefined;
  const dayRevision = day.source!.revision + 1;
  return auditChanges(
    changes,
    {
      kind: 'itinerary',
      mode: 'day-edits',
      dayId: day.source!._id.toString(),
      dayRevision,
      ...(previousDayTitle !== undefined ? { previousDayTitle } : {}),
      ...(day.location !== undefined && { previousDayLocation: day.source!.location ?? null }),
      activities,
    },
    String(dayRevision)
  );
}

function validItineraryDayIds(ids: unknown): ids is string[] {
  if (!Array.isArray(ids) || ids.length > 60) return false;
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string' || !idSchema.safeParse(id).success) return false;
    const lower = id.toLowerCase();
    if (seen.has(lower)) return false;
    seen.add(lower);
  }
  return true;
}

function expenseUndoPayload(
  p: Extract<LedgerProposal, { expenseId: string; changes: unknown }>,
  members: Participant[],
  before?: ExpenseEditContext['expense'],
  beforeItineraryDayIds?: string[],
  beforeActivity?: LinkedActivity
): { inverse: Inverse } | { blocked: 'incomplete' } | null {
  if (!before) return { blocked: 'incomplete' };
  const validDescription = (value: string) =>
    !!value.trim() && value.length <= MAX_EXPENSE_DESCRIPTION;
  const validCategory = (value: string) => (expenseCategories as readonly string[]).includes(value);
  // Only restore the link when this operation actually touched it. Never store display data as input.
  const priorLink =
    p.changes.itineraryActivity === undefined
      ? {}
      : {
          itineraryActivity: beforeActivity
            ? { dayId: beforeActivity.dayId, activityId: beforeActivity.activityId }
            : null,
        };
  if (p.changes.mode === 'basic') {
    const previous: Extract<ExpenseUndoPayload, { mode: 'basic' }>['previous'] = { ...priorLink };
    if (p.changes.description !== undefined) {
      if (!validDescription(before.description)) return { blocked: 'incomplete' };
      previous.description = before.description;
    }
    if (p.changes.date !== undefined) {
      if (!isCalendarDate(before.date)) return { blocked: 'incomplete' };
      previous.date = before.date;
    }
    if (p.changes.category !== undefined) {
      if (!validCategory(before.category)) return { blocked: 'incomplete' };
      previous.category = before.category;
    }
    if (p.changes.itineraryDayIds !== undefined) {
      if (!validItineraryDayIds(beforeItineraryDayIds)) return { blocked: 'incomplete' };
      previous.itineraryDayIds = beforeItineraryDayIds.map((id) => id.toLowerCase());
    }
    if (!Object.keys(previous).length) return null;
    return {
      inverse: {
        kind: 'ledger',
        expenseId: p.expenseId,
        baseCurrency: p.baseCurrency,
        mode: 'basic',
        previous,
      },
    };
  }
  const memberIds = new Set(members.map((m) => m.id));
  const payerId = before.payerId;
  if (
    !payerId ||
    !idSchema.safeParse(payerId).success ||
    !memberIds.has(payerId) ||
    !validDescription(before.description) ||
    !isCalendarDate(before.date) ||
    !validCategory(before.category) ||
    !isSupportedCurrency(before.currency) ||
    !Number.isFinite(before.originalAmount) ||
    before.originalAmount <= 0 ||
    roundMoney(before.originalAmount) !== before.originalAmount ||
    !Number.isFinite(before.exchangeRate) ||
    before.exchangeRate <= 0 ||
    (before.currency === p.baseCurrency && before.exchangeRate !== 1) ||
    !Number.isFinite(before.amount) ||
    before.amount < 0.01 ||
    before.amount > MAX_EXPENSE_AMOUNT ||
    roundMoney(before.originalAmount * before.exchangeRate) !== before.amount ||
    !before.splits.length ||
    before.splits.length > MAX_EXPENSE_MEMBERS
  )
    return { blocked: 'incomplete' };
  if (p.changes.itineraryDayIds !== undefined && !validItineraryDayIds(beforeItineraryDayIds))
    return { blocked: 'incomplete' };

  const seen = new Set<string>();
  const splits: { userId: string; shareAmount: number }[] = [];
  let sum = 0;
  for (const s of before.splits) {
    if (
      !s.userId ||
      !idSchema.safeParse(s.userId).success ||
      !memberIds.has(s.userId) ||
      seen.has(s.userId) ||
      !isCentShare(s.shareAmount) ||
      s.shareAmount > MAX_EXPENSE_AMOUNT
    )
      return { blocked: 'incomplete' };
    seen.add(s.userId);
    splits.push({ userId: s.userId, shareAmount: s.shareAmount });
    sum += s.shareAmount;
  }
  if (roundMoney(sum - before.amount) !== 0) return { blocked: 'incomplete' };

  return {
    inverse: {
      kind: 'ledger',
      expenseId: p.expenseId,
      baseCurrency: p.baseCurrency,
      mode: 'split',
      previous: {
        description: before.description,
        category: before.category,
        date: before.date,
        payerId,
        amount: before.amount,
        originalAmount: before.originalAmount,
        currency: before.currency,
        exchangeRate: before.exchangeRate,
        splits,
        ...priorLink,
        ...(p.changes.itineraryDayIds !== undefined && beforeItineraryDayIds
          ? { itineraryDayIds: beforeItineraryDayIds.map((id) => id.toLowerCase()) }
          : {}),
      },
    },
  };
}

export function ledgerChanges(
  p: LedgerProposal,
  members: Participant[],
  before?: ExpenseEditContext['expense'],
  revision?: string,
  incomplete = false,
  itinerary?: {
    beforeItineraryDayIds?: string[];
    itineraryDayLabels?: ReadonlyMap<string, string>;
    beforeActivity?: LinkedActivity;
    activity?: LinkedActivity;
  }
) {
  const changes: ActivityChange[] = [];
  const person = (id: string) => members.find((m) => m.id === id)?.displayName ?? '—';
  const unit = p.baseCurrency;
  const formatDays = (ids?: readonly string[]) => {
    if (!ids?.length) return null;
    return ids.map((id) => itinerary?.itineraryDayLabels?.get(id) ?? id.slice(-6)).join(', ');
  };
  if ('fromId' in p) {
    return auditChanges([
      {
        field: 'payment',
        before: null,
        after: p.amount,
        unit,
        label: person(p.fromId) + ' → ' + person(p.toId),
      },
    ]);
  }
  if ('expenseId' in p && 'uploadIds' in p) {
    return auditChanges([
      { field: 'receipts', before: null, after: p.uploadIds.length, label: before?.description },
    ]);
  }
  const undoCheck =
    'expenseId' in p && 'changes' in p && revision
      ? expenseUndoPayload(
          p,
          members,
          incomplete ? undefined : before,
          incomplete ? undefined : itinerary?.beforeItineraryDayIds,
          itinerary?.beforeActivity
        )
      : null;
  const inverse = undoCheck && 'inverse' in undoCheck ? undoCheck.inverse : undefined;
  const blocked = undoCheck && 'blocked' in undoCheck ? undoCheck.blocked : undefined;
  const next = 'expenseId' in p ? ('changes' in p ? p.changes : null) : p;
  for (const field of ['description', 'date', 'category'] as const) {
    if (!next || next[field] !== undefined)
      changes.push({ field, before: before?.[field] ?? null, after: next?.[field] ?? null });
  }
  if (next?.itineraryActivity !== undefined) {
    const label = (a?: LinkedActivity) =>
      a ? `Day ${a.dayNumber} · ${a.title} · ${a.activityId.slice(-6)}` : null;
    changes.push({
      field: 'activity',
      before: label(itinerary?.beforeActivity),
      after: label(itinerary?.activity),
    });
  }
  if (next?.itineraryDayIds !== undefined) {
    // Keep order in the delta, including edits that only move the daily rounding remainder.
    changes.push({
      field: 'itineraryDays',
      before: formatDays(itinerary?.beforeItineraryDayIds),
      after: formatDays(next.itineraryDayIds),
    });
  }
  if (next && !('payerId' in next)) return auditChanges(changes, inverse, revision, blocked);
  const preview = next && expensePreview({ ...p, ...next }, members);
  changes.push(
    { field: 'amount', before: before?.amount ?? null, after: preview?.total ?? null, unit },
    { field: 'payer', before: before?.payerName ?? null, after: next ? person(next.payerId) : null }
  );
  if (
    before &&
    next &&
    before.payerId !== next.payerId &&
    before.payerName === person(next.payerId)
  )
    changes.push({
      field: 'payerChanged',
      summaryOnly: true,
      label: before.payerName,
      before: null,
      after: null,
    });
  if ((before && before.currency !== unit) || (next && next.currency !== unit)) {
    changes.push(
      {
        field: 'originalAmount',
        before: before ? before.currency + ' ' + before.originalAmount : null,
        after: next ? next.currency + ' ' + next.amount : null,
      },
      { field: 'rate', before: before?.exchangeRate ?? null, after: next?.exchangeRate ?? null }
    );
  }
  const old = new Map(before?.splits?.map((s, i) => [s.userId ?? 'former-' + i, s]));
  const updated = new Map(preview?.shares.map((s) => [s.id, s.amount]));
  for (const id of new Set([...old.keys(), ...updated.keys()])) {
    changes.push({
      field: 'shares',
      label: old.get(id)?.displayName ?? person(id),
      unit,
      before: old.get(id)?.shareAmount ?? null,
      after: updated.get(id) ?? null,
    });
  }
  if (next && 'uploadIds' in next && next.uploadIds?.length)
    changes.push({ field: 'receipts', before: null, after: next.uploadIds.length });
  return auditChanges(changes, inverse, revision, blocked);
}
