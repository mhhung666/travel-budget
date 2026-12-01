import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState } from 'react-native';
import { router } from 'expo-router';
import { onlineManager } from '@tanstack/react-query';
import type { ExpenseOptions } from '@/api/contracts';
import { goBack } from '@/components/navigation';
import { FormPage } from '@/components/screen';
import { Action, Notice } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { TripContext } from '@/features/navigation/TripContext';
import { useMessages } from '@/i18n/useMessages';
import { useOnline } from '@/providers/useOnline';
import type { PendingScope } from '@/storage/pendingExpenses';
import { DraftForm } from './DraftForm';
import type { UnconfirmedReason } from './entry';
import { useExpenseEntry, usePendingExpenses } from './entryProvider';
import { useDenyExpenseOptions, useExpenseOptions } from './entryQueries';
import { PendingSection } from './PendingSection';
import { createMemberLabelIndex, expenseMembers } from './rows';
import { SavedExpense } from './SavedExpense';
import type { NewExpenseBanner, NewExpenseSaved } from './useNewExpenseEntryController';

/**
 * Add a currency expense with a confirmed split between chosen members: fill in, preview the backend's split,
 * confirm. Confirming freezes the request on the device before anything is sent; the entry engine
 * owns it from there, so closing this screen never loses or cancels it.
 */
export function NewExpenseScreen({ tripId, selection }: { tripId: string; selection?: string }) {
  const { manager } = useAuth();
  const { scope } = useExpenseEntry();
  return (
    <ScopedNewExpenseScreen
      key={JSON.stringify([
        scope?.environment,
        scope?.accountId,
        manager.getSignInVersion(),
        tripId,
      ])}
      tripId={tripId}
      selection={selection}
    />
  );
}

/** Reuses the raw-input editor, with all preview/submit paths disabled in local mode. */
export function LocalDraftForm({
  scope,
  tripId,
  options,
}: {
  scope: PendingScope;
  tripId: string;
  options: ExpenseOptions;
}) {
  return (
    <DraftForm
      scope={scope}
      tripId={tripId}
      options={options}
      localOnly
      rememberTrip
      refreshOptions={() => Promise.reject(new Error('LOCAL_ONLY'))}
      onSubmitting={() => {}}
      onSaved={() => {}}
      onBanner={() => {}}
      onUnconfirmed={() => {}}
      onDenied={() => {}}
    />
  );
}

function ScopedNewExpenseScreen({ tripId, selection }: { tripId: string; selection?: string }) {
  const { manager } = useAuth();
  const version = manager.getSignInVersion();
  const fallbackStarted = useRef(false);
  const t = useMessages();
  const online = useOnline();
  const options = useExpenseOptions(tripId);
  const denyOptions = useDenyExpenseOptions(tripId);
  const pending = usePendingExpenses(tripId);
  const { scope } = useExpenseEntry();
  const { catalog } = useDraftCatalog();
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState<NewExpenseSaved | null>(null);
  const [banner, setBanner] = useState<NewExpenseBanner>(null);
  const [reasons, setReasons] = useState<Record<string, UnconfirmedReason>>({});
  const records = pending.data ?? [];
  // Never leave a previously cached member payload visible after access is denied.
  const denied = isAccessDenied(options.error) || !scope || !catalog.isVisible(scope, tripId);
  const savedLabels = useMemo(
    () =>
      createMemberLabelIndex(
        denied ? undefined : options.data?.members,
        saved ? expenseMembers(saved.expense) : [],
        scope?.accountId,
        t
      ),
    [denied, options.data, saved, scope?.accountId, t]
  );
  // Unconfirmed requests replace the form, but not while this screen is still sending one itself.
  const showPending = !saved && !submitting && records.length > 0;
  // Rereads the device list before the form gives way, so it never flashes back as idle.
  const setBusy = async (busy: boolean) => {
    if (!busy) await pending.refetch();
    setSubmitting(busy);
  };

  const confirmedDenial =
    !options.isFetching && (isAccessDenied(options.error) || (!options.authorized && denied));
  useEffect(() => {
    if (
      fallbackStarted.current ||
      !online ||
      !confirmedDenial ||
      !onlineManager.isOnline() ||
      AppState.currentState !== 'active' ||
      pending.isPending ||
      pending.isError ||
      showPending ||
      submitting ||
      saved ||
      manager.getSignInVersion() !== version ||
      manager.getSnapshot().status !== 'signedIn' ||
      manager.getSnapshot().user?.id !== scope?.accountId
    )
      return;
    fallbackStarted.current = true;
    router.replace({ pathname: '/record', params: { manual: '1' } });
  }, [
    confirmedDenial,
    online,
    pending.isPending,
    pending.isError,
    showPending,
    submitting,
    saved,
    manager,
    version,
    scope,
  ]);

  const body = (() => {
    if (saved) {
      if (denied) return <Notice tone="danger">{t.notFound}</Notice>;
      return (
        <SavedExpense
          labels={savedLabels}
          saved={saved}
          tripId={tripId}
          onAnother={() => setSaved(null)}
        />
      );
    }
    if (pending.isError) {
      // Without the device database nothing can be saved first, so nothing may be sent.
      return (
        <>
          <Notice tone="danger">{t.entryNotSent}</Notice>
          <Action
            testID="new-expense-retry"
            label={t.retry}
            onPress={() => void pending.refetch()}
          />
        </>
      );
    }
    if (pending.isPending) return null;
    // Unconfirmed requests come from the device, so they are shown (and can be looked up) even
    // when the member options cannot be loaded, for instance after losing access to the trip.
    if (showPending) {
      return (
        <PendingSection
          records={records}
          reasons={reasons}
          onSaved={setSaved}
          onReason={(id, reason) => setReasons((all) => ({ ...all, [id]: reason }))}
          onSettled={(outcome) => {
            if (outcome.kind === 'rejected') setBanner('rejected');
            void pending.refetch();
          }}
        />
      );
    }
    if (denied) return <Notice tone="danger">{t.notFound}</Notice>;
    if (options.isPending) {
      return online ? <ActivityIndicator accessibilityLabel={t.loading} /> : null;
    }
    if (!options.data || !options.authorized) {
      return (
        <>
          {options.isFetching ? (
            <ActivityIndicator accessibilityLabel={t.loading} />
          ) : (
            <Notice tone="danger">{errorMessage(options.error, t)}</Notice>
          )}
          <Action
            testID="new-expense-retry"
            label={t.retry}
            disabled={!online || options.isFetching}
            onPress={() => void options.refetch()}
          />
        </>
      );
    }
    return (
      <DraftForm
        key={`${scope?.environment}/${scope?.accountId}/${tripId}`}
        scope={scope!}
        rememberTrip={selection !== 'automatic'}
        tripId={tripId}
        options={options.data}
        refreshOptions={async () => {
          const result = await options.refetch({ throwOnError: true });
          if (!result.data) throw new Error('OPTIONS_UNAVAILABLE');
          return result.data;
        }}
        onSubmitting={setBusy}
        onSaved={setSaved}
        onBanner={setBanner}
        onUnconfirmed={(id, reason) => setReasons((all) => ({ ...all, [id]: reason }))}
        onDenied={(error) => {
          // The preview learned first. Recording it as the options' error hides the form now and
          // keeps it hidden through later failures; rereading them confirms it with the server.
          denyOptions(error);
          void options.refetch();
        }}
      />
    );
  })();

  return (
    <FormPage
      key={saved ? 'saved' : showPending ? 'pending' : 'form'}
      backLabel={t.backShort}
      backTestID="new-expense-back"
      title={!saved && !showPending ? t.addExpense : undefined}
      onBack={() => goBack({ pathname: '/trips/[id]/expenses', params: { id: tripId } })}
    >
      <TripContext tripId={tripId} />
      {!submitting &&
        !saved &&
        !showPending &&
        (denied ||
          !options.authorized ||
          !options.data ||
          pending.isPending ||
          pending.isError) && (
          <Action
            variant="ghost"
            label={t.switchTrip}
            testID="new-expense-switch-trip"
            onPress={() => {
              if (
                !scope ||
                manager.getSignInVersion() !== version ||
                manager.getSnapshot().user?.id !== scope.accountId ||
                !['signedIn', 'local'].includes(manager.getSnapshot().status)
              )
                return;
              router.replace({ pathname: '/record', params: { manual: '1', returnTrip: tripId } });
            }}
          />
        )}
      {!online && !saved && <Notice tone="warning">{t.offlineEntry}</Notice>}
      {!online && !saved && !denied && (
        <Action
          secondary
          label={t.localDrafts}
          onPress={() => router.replace({ pathname: '/drafts/[id]', params: { id: tripId } })}
        />
      )}
      {banner === 'rejected' && !saved && <Notice tone="danger">{t.entryRejected}</Notice>}
      {banner === 'not-sent' && !saved && <Notice tone="danger">{t.entryNotSent}</Notice>}
      {body}
    </FormPage>
  );
}
