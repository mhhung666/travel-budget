'use client';
import { useEffect, useMemo, useState } from 'react';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { useExpenseOutbox } from '@/hooks/useExpenseOutbox';
import { useExpenseMutations } from '@/hooks/queries/useExpenseMutations';
import { useMembers, useCurrentUser, useItinerary } from '@/hooks/queries/useTripQueries';
import {
  isLegacyExpenseRequest,
  saveExpenseOutbox,
  type ExpenseOutboxEntry,
} from '@/lib/expenseOutbox';
import { buildOptimisticExpense } from '@/lib/optimisticExpense';
import { ExpenseFormSheet } from '@/components/trips/DeferredDialogs';
import { ResponsiveFormSheet } from '@/components/common/ResponsiveFormSheet';
import { QueryStatus } from '@/components/common/QueryStatus';
import { Button } from '@/components/ui/button';

function download(entry: ExpenseOutboxEntry) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(entry.vars.input, null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `expense-draft-${entry.vars.input.client_request_id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function EditDraft({ entry, onClose }: { entry: ExpenseOutboxEntry; onClose: () => void }) {
  const members = useMembers(entry.vars.tripId);
  const user = useCurrentUser();
  const activityLink = entry.vars.input.itinerary_activity;
  const itinerary = useItinerary(entry.vars.tripId, !!activityLink);
  const { create } = useExpenseMutations(entry.vars.tripId);
  const t = useTranslations('offline');
  const expense = useMemo(
    () =>
      buildOptimisticExpense(entry.vars.input, {
        tripId: entry.vars.tripId,
        id: 'draft',
        members: [],
        createdAt: new Date(entry.createdAt).toISOString(),
      }),
    [entry]
  );
  if (!members.data?.length || !user.data || (activityLink && !itinerary.data))
    return (
      <ResponsiveFormSheet
        open
        onOpenChange={(open) => !open && onClose()}
        title={t('draftsTitle')}
      >
        <p>{t('draftAccessMessage')}</p>
        <QueryStatus query={members} />
        <QueryStatus query={user} />
        {activityLink && <QueryStatus query={itinerary} />}
        <Button onClick={() => download(entry)}>{t('exportDraft')}</Button>
      </ResponsiveFormSheet>
    );
  return (
    <ExpenseFormSheet
      baseCurrency={entry.vars.input.base_currency ?? 'TWD'}
      mode="add"
      tripId={entry.vars.tripId}
      open
      onClose={onClose}
      members={members.data}
      currentUser={user.data}
      expense={expense}
      recoveryActivity={activityLink}
      itineraryDays={itinerary.data}
      onSubmit={async (data) => {
        await create.enqueue({
          tripId: entry.vars.tripId,
          contractVersion: 2,
          replacesRequestId: entry.vars.input.client_request_id,
          input: {
            ...data,
            itinerary_activity: data.itinerary_activity ?? undefined,
            base_currency: entry.vars.input.base_currency ?? 'TWD',
            original_amount: Number(data.original_amount),
            exchange_rate: Number(data.exchange_rate),
          },
        });
        onClose();
      }}
    />
  );
}

/** Global access keeps rejected input recoverable even after trip membership is revoked. */
export function ExpenseDraftRecovery() {
  const { data = {} } = useExpenseOutbox();
  const client = useQueryClient();
  const t = useTranslations('offline');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseOutboxEntry>();
  const [error, setError] = useState('');
  const failed = Object.values(data).filter((entry) => entry.status !== 'done');
  const online = useOnlineStatus();
  const [delayed, setDelayed] = useState(false);
  const saving =
    online &&
    failed.length > 0 &&
    failed.every((entry) => entry.status === 'pending' && !isLegacyExpenseRequest(entry.vars));
  // A quick online submission is ordinary progress, not a draft to recover.
  // Long waits, disconnections and rejected entries must remain accessible.
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(saving), saving ? 3000 : 0);
    return () => clearTimeout(timer);
  }, [saving]);
  if (!failed.length && !editing) return null;
  if (saving && !delayed && !editing && !open) return null;
  return (
    <>
      <div
        role="status"
        className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm [overflow-wrap:anywhere]"
      >
        <span className="min-w-0 flex-[1_1_14rem]">
          {t(saving ? 'checkingExpenses' : 'draftsMessage', { count: failed.length })}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-auto min-h-11 max-w-full whitespace-normal"
          onClick={() => setOpen(true)}
        >
          {t('reviewDrafts')}
        </Button>
      </div>
      <ResponsiveFormSheet open={open && !editing} onOpenChange={setOpen} title={t('draftsTitle')}>
        {error && <p role="alert">{error}</p>}
        <ul className="space-y-4">
          {failed.map((entry) => {
            // Legacy requests are never sent; like rejected drafts, only the user resolves them.
            const legacy = entry.status === 'pending' && isLegacyExpenseRequest(entry.vars);
            return (
              <li
                key={entry.vars.input.client_request_id}
                className="space-y-2 rounded-lg border p-3 [overflow-wrap:anywhere]"
              >
                <p className="font-medium">
                  {entry.vars.input.description} · {entry.vars.input.currency}{' '}
                  {entry.vars.input.original_amount}
                </p>
                <p className="text-sm text-muted-foreground">
                  {legacy
                    ? t('legacyDraft')
                    : t(entry.status === 'failed' ? 'expenseNeedsReview' : 'pending')}
                </p>
                <div className="flex flex-wrap gap-2 [&>button]:h-auto [&>button]:min-h-11 [&>button]:max-w-full [&>button]:whitespace-normal">
                  {entry.status === 'failed' && (
                    <Button onClick={() => setEditing(entry)}>{t('editDraft')}</Button>
                  )}
                  <Button variant="outline" onClick={() => download(entry)}>
                    {t('exportDraft')}
                  </Button>
                  <Button
                    disabled={entry.status !== 'failed' && !legacy}
                    variant="ghost"
                    onClick={async () => {
                      if (!window.confirm(t('discardDraftConfirm'))) return;
                      try {
                        await saveExpenseOutbox(client, entry.vars, entry.context, 'done');
                      } catch {
                        setError(t('discardFailed'));
                      }
                    }}
                  >
                    {t('discardDraft')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </ResponsiveFormSheet>
      {editing && (
        <EditDraft
          entry={editing}
          onClose={() => {
            setEditing(undefined);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
