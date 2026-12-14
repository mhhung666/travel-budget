import { randomUUID } from 'node:crypto';
import type { BudgetFields, ExpenseEditContext } from '@travel-budget/contracts';
import type { PlannedDay } from './itineraryEdits';
import type { DayProposal } from './itineraryProposal';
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
    | 'dayTitle'
    | 'amount'
    | 'payer'
    | 'shares'
    | 'date'
    | 'category'
    | 'payment'
    | 'receipts'
    | 'originalAmount'
    | 'rate';
  before: Value;
  after: Value;
  label?: string;
  unit?: string;
  beforeType?: string;
  afterType?: string;
};
type Inverse =
  | { kind: 'budget'; currency: string; previous: BudgetFields | null }
  | { kind: 'member'; memberId: string; previous: string }
  | { kind: 'trip'; previous: { name?: string; description?: string } };

export type Audit = {
  changes: ActivityChange[];
  undo?: Inverse & { requestId: string; revision: string };
};

// Persist only the fields shown in the owner's history, in the same transaction as the
// decision. Never reconstruct a reviewed write from the original assistant proposal.
export function auditChanges(
  changes: ActivityChange[],
  inverse?: Inverse,
  revision?: string
): Audit {
  const delta = changes.filter((c) => c.before !== c.after || c.beforeType !== c.afterType);
  return {
    changes: delta,
    ...(delta.length && inverse && revision
      ? { undo: { ...inverse, requestId: randomUUID(), revision } }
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

export function dayChanges(day: DayProposal, original?: Clock & { title: string }) {
  const changes: ActivityChange[] = [];
  if (day.kind === 'append') {
    if (day.dayTitle) changes.push({ field: 'dayTitle', before: null, after: day.dayTitle });
    for (const a of day.activities)
      changes.push({ field: 'activity', before: null, after: activityText(a), afterType: a.type });
  } else if (original) {
    changes.push({
      field: 'activity',
      before: activityText(original),
      after: activityText({ ...day, title: original.title }),
    });
  }
  return auditChanges(changes);
}

export function batchChanges(day: PlannedDay) {
  const changes: ActivityChange[] = [];
  if (day.edit.dayTitle)
    changes.push({
      field: 'dayTitle',
      before: day.source?.title ?? null,
      after: day.edit.dayTitle,
    });
  const prior = day.source?.activities ?? [];
  const describe = (list: typeof prior) =>
    new Map(
      list.map((a, i) => [
        a._id.toString(),
        { text: (day.edit.order ? i + 1 + '. ' : '') + activityText(a), type: a.type },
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
    });
  }
  return auditChanges(changes);
}

export function ledgerChanges(
  p: LedgerProposal,
  members: Participant[],
  before?: ExpenseEditContext['expense']
) {
  const changes: ActivityChange[] = [];
  const person = (id: string) => members.find((m) => m.id === id)?.displayName ?? '—';
  const unit = p.baseCurrency;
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
  const next = 'expenseId' in p ? ('changes' in p ? p.changes : null) : p;
  for (const field of ['description', 'date', 'category'] as const) {
    if (!next || next[field] !== undefined)
      changes.push({ field, before: before?.[field] ?? null, after: next?.[field] ?? null });
  }
  if (next && !('payerId' in next)) return auditChanges(changes);
  const preview = next && expensePreview({ ...p, ...next }, members);
  changes.push(
    { field: 'amount', before: before?.amount ?? null, after: preview?.total ?? null, unit },
    { field: 'payer', before: before?.payerName ?? null, after: next ? person(next.payerId) : null }
  );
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
  return auditChanges(changes);
}
