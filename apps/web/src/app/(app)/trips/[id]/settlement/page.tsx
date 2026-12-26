'use client';
import { TripLedgerProvider } from '@/components/trips/space/LedgerCurrency';
import { RecordPaymentDialog } from '@/components/trips/DeferredDialogs';
import { combineReadStates } from '@/lib/queryReadState';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useMemo, useState } from 'react';
import { ROUTES } from '@/constants/routes';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  SettlementSummary,
  SettlementBalances,
  SettlementPlan,
  PaymentHistory,
  type PaymentMemberOption,
} from '@/components/settlement';
import { ExportMenu } from '@/components/export';
import { useSettlement, useTrip, useTripMembership, usePaymentMutations } from '@/hooks/queries';
import { useDialog } from '@/hooks/useDialog';
import { useToast } from '@/hooks/use-toast';
import { ConfirmDialog } from '@/components/common';
import { useTripSpaceActions } from '@/components/trips/space/TripSpaceContext';
import { exportSettlement, type ExportFormat } from '@/lib/exporters';
import type { Transaction } from '@/types';
import type { RecordPaymentInput } from '@/lib/validation';
import { SettlementSkeleton } from '@/components/skeletons';
import { usePageLoading } from '@/hooks/usePageLoading';
import { MONEY_EPSILON } from '@/lib/money';

export default function SettlementPage() {
  const params = useParams();
  const tripId = params.id as string;
  const tSettlement = useTranslations('settlement');
  const tExport = useTranslations('export');
  const tCommon = useTranslations('common');
  const { toast } = useToast();

  const tripQuery = useTrip(tripId);
  const { data: trip } = tripQuery;
  const settlementQuery = useSettlement(tripId);
  const { data: settlement = { balances: [], transactions: [], payments: [], totalExpenses: 0 } } =
    settlementQuery;
  const loading = usePageLoading(settlementQuery);
  const membership = useTripMembership(tripId);
  const { isMember, currentUser, members } = membership;
  // One interrupted page load can fail all three reads. One retry must also
  // restore membership before enabling settlement actions.
  const reads = combineReadStates([tripQuery, settlementQuery, membership.query]);
  const paymentMutations = usePaymentMutations(tripId);
  const { openAddExpense } = useTripSpaceActions();

  const recordDialog = useDialog<{
    fromId?: string;
    toId?: string;
    amount?: number;
    revision: string;
    baseCurrency: string;
  }>();
  const deletePaymentDialog = useDialog<{ id: string; revision: string; baseCurrency: string }>();

  const { balances, transactions, payments, totalExpenses } = settlement;

  // 成員結算保留服務算出的 ID；顯示名稱可以相同，不能拿來反查成員。
  const memberOptions = useMemo<PaymentMemberOption[]>(() => {
    const counts = new Map<string, number>();
    for (const b of balances) counts.set(b.username, (counts.get(b.username) ?? 0) + 1);
    return balances.map((b) => ({
      id: b.userId,
      name: counts.get(b.username)! > 1 ? `${b.username} (${b.userId.slice(-6)})` : b.username,
    }));
  }, [balances]);

  // A cached settlement may still describe the previous roster. Don't ask
  // someone to invite another person again, or offer stale payer/payee IDs.
  const balanceIds = new Set(memberOptions.map(({ id }) => id).filter(Boolean));
  const rosterMatches =
    balanceIds.size === members.length && members.every(({ id }) => balanceIds.has(id));
  const solo = members.length < 2;
  const canRecord = isMember && !solo && rosterMatches;
  const hasExpenses = totalExpenses >= MONEY_EPSILON;
  const hasActivity = hasExpenses || payments.length > 0 || transactions.length > 0;
  const showBalances = hasActivity && balances.length > 1;
  const showPlan = !hasActivity || transactions.length > 0;

  // 以我為中心（5.4）：頁首摘要講「我」的應收應付；與我有關的轉帳排最前。
  const myBalance = useMemo(
    () => (currentUser ? (balances.find((b) => b.userId === currentUser.id) ?? null) : null),
    [balances, currentUser]
  );
  const hasMyPayments =
    currentUser != null &&
    payments.some((p) => p.fromId === currentUser.id || p.toId === currentUser.id);
  const orderedTransactions = useMemo(() => {
    const myId = currentUser?.id;
    if (!myId) return transactions;
    const labels = new Map(memberOptions.map(({ id, name }) => [id, name]));
    return transactions
      .map((tx) => ({
        ...tx,
        from: (tx.fromId && labels.get(tx.fromId)) || tx.from,
        to: (tx.toId && labels.get(tx.toId)) || tx.to,
      }))
      .sort(
        (a, b) =>
          Number(b.fromId === myId || b.toId === myId) -
          Number(a.fromId === myId || a.toId === myId)
      );
  }, [transactions, memberOptions, currentUser?.id]);
  const avatarById = useMemo(
    () => Object.fromEntries(members.map((m) => [m.id, m.avatar_url ?? null])),
    [members]
  );

  const virtualMemberIds = useMemo(
    () => new Set(members.filter((m) => m.is_virtual).map((m) => m.id)),
    [members]
  );
  const handleMarkPaid = (tx: Transaction) => {
    if (!canRecord || !tx.fromId || !tx.toId) return;
    recordDialog.openDialog({
      fromId: tx.fromId,
      toId: tx.toId,
      amount: tx.amount,
      revision: settlement.settlementRevision!,
      baseCurrency: settlement.ledger!.baseCurrency,
    });
  };

  // 提醒還款：當事人對欠他款的成員寄出提醒 Email。以 `${fromId}__${toId}` 標記寄送中的列。
  const [remindingKey, setRemindingKey] = useState<string | null>(null);
  const handleRemind = async (tx: Transaction) => {
    const debtorId = tx.fromId;
    if (!debtorId || virtualMemberIds.has(debtorId) || remindingKey) return;
    setRemindingKey(`${tx.fromId}__${tx.toId}`);
    try {
      await paymentMutations.remind.mutateAsync(debtorId);
      toast({ title: tSettlement('reminderSent') });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      const known = ['remindFailedNoEmail', 'remindFailedNotOwed', 'remindFailed'];
      toast({
        variant: 'destructive',
        title: tCommon('errorTitle'),
        description: tSettlement(known.includes(code) ? code : 'remindFailed'),
      });
    } finally {
      setRemindingKey(null);
    }
  };

  const openBlankRecord = () => {
    if (!canRecord) return;
    recordDialog.openDialog({
      revision: settlement.settlementRevision!,
      baseCurrency: settlement.ledger!.baseCurrency,
    });
  };

  const handleRecordSubmit = async (input: RecordPaymentInput) => {
    await paymentMutations.record.mutateAsync({
      ...input,
      expected_revision: recordDialog.data!.revision,
      base_currency: recordDialog.data!.baseCurrency,
    });
    toast({ title: tSettlement('paymentRecorded') });
  };

  const handleDeletePayment = (id: string) =>
    deletePaymentDialog.openDialog({
      id,
      revision: settlement.paymentRevisions![id],
      baseCurrency: settlement.ledger!.baseCurrency,
    });

  const confirmDeletePayment = async () => {
    const id = deletePaymentDialog.data;
    if (!id) return;
    try {
      await paymentMutations.remove.mutateAsync({
        paymentId: id.id,
        revision: id.revision,
        baseCurrency: id.baseCurrency,
      });
      deletePaymentDialog.closeDialog();
      toast({ title: tCommon('deleted') });
    } catch (err: unknown) {
      toast({
        variant: 'destructive',
        title: tCommon('errorTitle'),
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const buildExport = (format: ExportFormat) =>
    exportSettlement(
      { balances, transactions, payments, totalExpenses, ledger: settlementQuery.data?.ledger },
      format,
      {
        heading: tExport('settlement.heading'),
        totalExpenses: tExport('settlement.totalExpenses'),
        balancesHeading: tExport('settlement.balancesHeading'),
        paymentsHeading: tSettlement('paymentHistory'),
        transfersHeading: tExport('settlement.transfersHeading'),
        noTransfers: tExport('settlement.noTransfers'),
        columns: {
          member: tExport('settlement.colMember'),
          paid: tExport('settlement.colPaid'),
          owed: tExport('settlement.colOwed'),
          balance: tExport('settlement.colBalance'),
          kind: tExport('settlement.colKind'),
          from: tExport('settlement.colFrom'),
          to: tExport('settlement.colTo'),
          recordedAt: tExport('settlement.colRecordedAt'),
        },
      }
    );

  if (loading || (isMember && !rosterMatches && reads.isFetching && !reads.isError)) {
    return <SettlementSkeleton />;
  }

  if (settlementQuery.data === undefined) return <QueryStatus query={reads} />;

  return (
    <TripLedgerProvider value={settlementQuery.data.ledger?.baseCurrency ?? null}>
      <div className="container mx-auto max-w-6xl py-4 px-4 sm:px-6">
        <QueryStatus query={reads} />
        {/* 頁首由行程空間殼提供，此列只放匯出 */}
        <div className="mb-4 flex items-center justify-end">
          <ExportMenu
            build={buildExport}
            fileBaseName={`${trip?.name ?? 'trip'}-${tExport('settlement.heading')}`}
            disabled={balances.length === 0}
          />
        </div>

        {/* 摘要：先講「我」的應收應付，總支出次之（訪客檢視退回總支出） */}
        {hasActivity && (
          <SettlementSummary
            totalExpenses={totalExpenses}
            myBalance={myBalance}
            hasMyPayments={hasMyPayments}
            solo={balances.length === 1}
            groupStatus={
              !showPlan &&
              showBalances &&
              balances.every((row) => Math.abs(row.balance) < MONEY_EPSILON)
                ? payments.length
                  ? 'allSettledTitle'
                  : 'noTransfersTitle'
                : undefined
            }
          />
        )}

        {(showBalances || showPlan) && (
          <div
            className={
              showBalances && showPlan ? 'grid grid-cols-1 md:grid-cols-2 gap-6' : undefined
            }
          >
            {/* 每人統計（我排最前） */}
            {showBalances && (
              <SettlementBalances
                balances={balances}
                transactions={orderedTransactions}
                onRecord={canRecord ? handleMarkPaid : undefined}
                avatarUrlById={avatarById}
                currentUserId={currentUser?.id}
              />
            )}

            {/* 結算方案（與我有關的轉帳排最前） */}
            {showPlan && (
              <SettlementPlan
                transactions={orderedTransactions}
                onMarkPaid={canRecord ? handleMarkPaid : undefined}
                avatarUrlById={avatarById}
                onRemind={canRecord ? handleRemind : undefined}
                virtualMemberIds={virtualMemberIds}
                currentUserId={isMember ? currentUser?.id : undefined}
                remindingKey={remindingKey}
                hasExpenses={hasExpenses}
                hasPayments={payments.length > 0}
                onAddExpense={isMember ? () => openAddExpense() : undefined}
              />
            )}
          </div>
        )}

        {/* 已結清紀錄 */}
        {(payments.length > 0 || isMember) && (
          <div className="mt-4">
            <PaymentHistory
              payments={payments}
              canManage={isMember && (solo || rosterMatches)}
              inviteHref={isMember && solo ? ROUTES.TRIP_MEMBERS(tripId) : undefined}
              onRecord={openBlankRecord}
              hasSuggestions={orderedTransactions.length > 0}
              onDelete={handleDeletePayment}
              hasExpenses={hasExpenses}
            />
          </div>
        )}

        <RecordPaymentDialog
          open={canRecord && recordDialog.open}
          onClose={recordDialog.closeDialog}
          members={memberOptions}
          initial={
            recordDialog.data?.fromId &&
            recordDialog.data?.toId &&
            recordDialog.data?.amount != null
              ? {
                  fromId: recordDialog.data.fromId,
                  toId: recordDialog.data.toId,
                  amount: recordDialog.data.amount,
                }
              : null
          }
          onSubmit={handleRecordSubmit}
        />

        <ConfirmDialog
          open={deletePaymentDialog.open}
          title={tSettlement('deletePayment')}
          message={tSettlement('deletePaymentConfirm')}
          severity="error"
          confirmText={tCommon('delete')}
          cancelText={tCommon('cancel')}
          loading={paymentMutations.remove.isPending}
          onConfirm={confirmDeletePayment}
          onCancel={deletePaymentDialog.closeDialog}
        />
      </div>
    </TripLedgerProvider>
  );
}
