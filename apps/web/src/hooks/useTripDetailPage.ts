import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { combineReadStates, needsInitialPlaceholder } from '@/lib/queryReadState';
import { useCallback, useMemo, useState } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import type { Expense, ItineraryDay } from '@/types';
import { EMPTY_EXPENSE_FILTERS, type ExpenseFilters } from '@/lib/expenseFilters';
import { useDialog } from '@/hooks/useDialog';
import { useToast } from '@/hooks/use-toast';
import type { ExpenseFormData } from '@/components/trips/detail/expense-form';
import {
  useTrip,
  useExpenses,
  useItinerary,
  useTripMembership,
  useExpenseMutations,
} from '@/hooks/queries';
import { getCorrectionTiming, trackProductEvent } from '@/lib/productEvents';

const EMPTY_ITINERARY: ItineraryDay[] = [];

/**
 * Controller hook for the trip expenses tab (trips/[id]/expenses/page.tsx).
 *
 * Owns the tab's data loading, edit/delete dialog state, filter state and the
 * action handlers. The add-expense flow and budget dialog moved up to the
 * trip-space shell (useTripSpace) so they are reachable from every tab; the
 * trip-info card and its edit dialog live on the itinerary tab (useEditTrip).
 */
export function useTripDetailPage(tripId: string, fromActivity = false) {
  const online = useOnlineStatus();
  const tExpense = useTranslations('expense');
  const tError = useTranslations('error');
  const tCommon = useTranslations('common');
  const tOffline = useTranslations('offline');

  const { toast } = useToast();

  // --- Data ---
  // On direct entry the action queue follows subscription order. Share the
  // shell's roster read before requesting the ledger rows and itinerary.
  const membership = useTripMembership(tripId);
  const tripQuery = useTrip(tripId);
  const { data: trip } = tripQuery;
  const expensesQuery = useExpenses(tripId, true, fromActivity);
  const { data: expenses = [] } = expensesQuery;
  // 行程日供支出表單「關聯行程日」下拉與支出卡的 Day 標籤使用（React Query 快取，與行程頁共用）。
  const itineraryQuery = useItinerary(tripId, true, fromActivity);
  const { data: itineraryDays = EMPTY_ITINERARY } = itineraryQuery;
  const { currentUser, members, isMember, isAdmin } = membership;
  const query = combineReadStates([tripQuery, expensesQuery]);
  const formQuery = combineReadStates([membership.query, itineraryQuery]);
  const formReady = formQuery.data !== undefined && (!online || !formQuery.isError) && isMember;

  const expenseMutations = useExpenseMutations(tripId);

  const loading = needsInitialPlaceholder(query, online);
  const error = !trip && query.data !== undefined ? tError('loadTripFailed') : '';

  // --- Dialog state ---
  const editExpenseDialog = useDialog<Expense>();
  const deleteExpenseDialog = useDialog<Expense>();

  // --- Filter state ---
  const [filters, setFilters] = useState<ExpenseFilters>(EMPTY_EXPENSE_FILTERS);

  // 本 trip 內已用過的標籤（供編輯支出表單的標籤自動完成建議）。
  const existingTags = useMemo(
    () => [...new Set(expenses.flatMap((e) => e.tags))].sort(),
    [expenses]
  );

  const toastError = (err: unknown) => {
    toast({
      variant: 'destructive',
      title: tCommon('errorTitle'),
      description: err instanceof Error ? err.message : String(err),
    });
  };

  // --- Handlers ---
  // Edit/delete stay online-only — guard so they don't hang while paused offline.
  const handleEditExpense = async (data: ExpenseFormData) => {
    const editingExpense = editExpenseDialog.data;
    if (!editingExpense) return;

    if (!onlineManager.isOnline()) {
      toast({
        variant: 'destructive',
        title: tOffline('writeUnavailableTitle'),
        description: tOffline('writeUnavailableMessage'),
      });
      return;
    }

    const refreshed = await expenseMutations.update.mutateAsync({
      expenseId: editingExpense.id,
      input: {
        base_currency: trip!.ledger!.baseCurrency,
        expected_revision: editingExpense.revision,
        ...(data.preserve_money
          ? {}
          : {
              payer_id: data.payer_id,
              original_amount: Number(data.original_amount),
              currency: data.currency,
              exchange_rate: Number(data.exchange_rate),
              splits: data.splits,
            }),
        // A link-only edit must not resubmit historical dates, splits or attachment keys.
        ...(data.itinerary_activity !== undefined
          ? { itinerary_activity: data.itinerary_activity }
          : {}),
        ...(data.description !== editingExpense.description
          ? { description: data.description.trim() }
          : {}),
        ...(data.category !== editingExpense.category ? { category: data.category } : {}),
        ...(data.date !== editingExpense.date ? { date: data.date } : {}),
        ...(JSON.stringify(data.attachments) !== JSON.stringify(editingExpense.attachments ?? [])
          ? { attachments: data.attachments }
          : {}),
        ...(JSON.stringify(data.itinerary_day_ids) !==
        JSON.stringify(editingExpense.itinerary_day_ids ?? [])
          ? { itinerary_day_ids: data.itinerary_day_ids }
          : {}),
        ...(JSON.stringify(data.tags) !== JSON.stringify(editingExpense.tags ?? [])
          ? { tags: data.tags }
          : {}),
      },
    });

    trackProductEvent('expense_correction', {
      action: 'edited',
      timing: getCorrectionTiming(editingExpense.created_at),
    });
    editExpenseDialog.closeDialog();
    toast({
      title: refreshed ? tExpense('success.updated') : tOffline('expenseRefreshFailed'),
      variant: refreshed ? 'success' : 'destructive',
    });
  };

  const openDeleteExpense = deleteExpenseDialog.openDialog;
  const handleDeleteExpense = useCallback(
    (expenseId: string) => {
      const expense = expenses.find((item) => item.id === expenseId);
      if (expense) openDeleteExpense(expense);
    },
    [expenses, openDeleteExpense]
  );

  const confirmDeleteExpense = async () => {
    const deletingExpense = deleteExpenseDialog.data;
    if (!deletingExpense) return;

    if (!onlineManager.isOnline()) {
      deleteExpenseDialog.closeDialog();
      toast({
        variant: 'destructive',
        title: tOffline('writeUnavailableTitle'),
        description: tOffline('writeUnavailableMessage'),
      });
      return;
    }

    try {
      const refreshed = await expenseMutations.remove.mutateAsync(deletingExpense);
      trackProductEvent('expense_correction', {
        action: 'deleted',
        timing: getCorrectionTiming(deletingExpense.created_at),
      });
      deleteExpenseDialog.closeDialog();
      toast({
        title: refreshed ? tCommon('deleted') : tOffline('expenseRefreshFailed'),
        description: refreshed ? tExpense('success.deleted') : undefined,
        variant: refreshed ? 'success' : 'destructive',
      });
    } catch (err: unknown) {
      toastError(err);
    }
  };

  return {
    query,
    formQuery,
    formReady,
    // data
    trip,
    expenses,
    members,
    itineraryDays,
    existingTags,
    currentUser,
    isMember: !!isMember,
    isAdmin: !!isAdmin,
    // status
    loading,
    error,
    // dialogs
    editExpenseDialog,
    deleteExpenseDialog,
    isDeletingExpense: expenseMutations.remove.isPending,
    // filter
    filters,
    setFilters,
    // handlers
    handleEditExpense,
    handleDeleteExpense,
    confirmDeleteExpense,
  };
}
