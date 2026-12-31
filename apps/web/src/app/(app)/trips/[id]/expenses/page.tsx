'use client';
import { ClientQueryBoundary } from '@/components/common/ClientQueryBoundary';
import { QueryStatus } from '@/components/common/QueryStatus';
import { QueryReadDialog } from '@/components/common/QueryReadDialog';

import { useIsRestoring } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { TripExpenses } from '@/components/trips/detail';
import { useTripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import { tripColumns } from '@/components/trips/space/tripLayout';

// Dialogs（新增支出與預算已上移到行程空間殼）
import { ExpenseFormSheet } from '@/components/trips/DeferredDialogs';

import { useTripDetailPage } from '@/hooks/useTripDetailPage';

import { ConfirmDialog, ErrorState } from '@/components/common';
import { ROUTES } from '@/constants/routes';
import { TripDetailSkeleton } from '@/components/skeletons';

/**
 * 行程空間的「支出」分頁。頁首／分頁列／摘要條／FAB 由 trips/[id]/layout.tsx 的
 * TripSpaceShell 提供，這裡只放內容：依日期分組的支出列表
 * （行程資訊卡在行程分頁，即空間落點 trips/[id]）。
 */
export default function TripDetailPage() {
  return (
    <ClientQueryBoundary fallback={<TripDetailSkeleton />}>
      <ExpensePageContent />
    </ClientQueryBoundary>
  );
}

function ExpensePageContent() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const tripId = params.id as string;
  const tTrips = useTranslations('trips');
  const tExpense = useTranslations('expense');
  const tCommon = useTranslations('common');

  const { openAddExpense, expenseCount } = useTripSpaceActions();
  const restoring = useIsRestoring();
  const requestedExpenseId = searchParams.get('expense');

  const {
    trip,
    expenses,
    members,
    itineraryDays,
    existingTags,
    currentUser,
    isMember,
    isAdmin,
    query,
    formQuery,
    formReady,
    loading,
    error,
    editExpenseDialog,
    deleteExpenseDialog,
    isDeletingExpense,
    filters,
    setFilters,
    handleEditExpense,
    handleDeleteExpense,
    confirmDeleteExpense,
  } = useTripDetailPage(tripId, !!requestedExpenseId);
  const openedExpenseId = useRef<string | null>(null);
  // Restored IndexedDB data may predate a just-confirmed change. Never freeze that
  // revision in a deep-linked editor before both member reads finish.
  const readyForShortcut =
    !restoring && formReady && !query.isFetching && !query.isError && !formQuery.isFetching;

  useEffect(() => {
    if (!readyForShortcut) return;
    if (!requestedExpenseId || openedExpenseId.current === requestedExpenseId) return;
    const expense = expenses.find((item) => item.id === requestedExpenseId);
    if (expense) {
      openedExpenseId.current = requestedExpenseId;
      editExpenseDialog.openDialog(expense);
    }
  }, [editExpenseDialog, expenses, requestedExpenseId, readyForShortcut]);

  if (loading) {
    return <TripDetailSkeleton expenseCount={expenseCount} />;
  }

  if (query.data === undefined) return <QueryStatus query={query} />;

  if (error || !trip) {
    return (
      <ErrorState
        message={error}
        onBack={() => router.push(ROUTES.TRIPS)}
        backText={tTrips('detail.backToTrips')}
      />
    );
  }

  return (
    <div className={`${tripColumns.expenses} py-4`}>
      <QueryStatus query={query} />
      <QueryStatus query={formQuery} />
      <TripExpenses
        tripId={tripId}
        expenses={expenses}
        members={members}
        itineraryDays={itineraryDays}
        tripName={trip.name}
        isCurrentUserMember={isMember}
        currentUserId={currentUser?.id}
        isCurrentUserAdmin={isAdmin}
        filters={filters}
        onFiltersChange={setFilters}
        onAdd={openAddExpense}
        onEdit={editExpenseDialog.openDialog}
        onDelete={handleDeleteExpense}
      />

      {/* Dialogs */}
      {editExpenseDialog.open && !formReady && (
        <QueryReadDialog query={formQuery} onClose={editExpenseDialog.closeDialog} />
      )}
      <ExpenseFormSheet
        mode="edit"
        tripId={tripId}
        open={editExpenseDialog.open && formReady}
        onClose={editExpenseDialog.closeDialog}
        onSubmit={handleEditExpense}
        onViewActivity={(id) => router.push(`/trips/${tripId}?activity=${id}`)}
        expense={editExpenseDialog.data}
        members={members}
        currentUser={currentUser}
        itineraryDays={itineraryDays}
        existingTags={existingTags}
        currencySettings={trip.currency_settings}
        tripName={trip.name}
      />

      <ConfirmDialog
        open={deleteExpenseDialog.open}
        title={tExpense('delete')}
        message={`${tExpense('confirm.delete')} ${tExpense('confirm.deleteMessage')}`}
        severity="error"
        confirmText={tCommon('delete')}
        cancelText={tCommon('cancel')}
        loading={isDeletingExpense}
        onConfirm={confirmDeleteExpense}
        onCancel={deleteExpenseDialog.closeDialog}
      />
    </div>
  );
}
