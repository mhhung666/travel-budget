import { activityExpenseDefaults } from '@travel-budget/contracts';
import { useItinerary } from '@/features/itinerary/queries';
import { activityExpenseMessages } from '@/i18n/activityExpenseMessages';
import { type ComponentProps, useEffect, useMemo, useRef, useState } from 'react';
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
import { useAppLocale, useMessages } from '@/i18n/useMessages';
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

type Source = { dayId?: string; activityId?: string };
type NewExpenseProps = { tripId: string; selection?: string; source?: Source };

// Only resolve the route while starting an entry. A failed refresh after confirmation must
// never replace the saved result or prevent recovery of an outstanding request.
function ActivityDraft({
  source,
  ...props
}: ComponentProps<typeof DraftForm> & { source: Source }) {
  const query = useItinerary(props.tripId);
  const locale = useAppLocale();
  const t = useMessages();
  const day = query.data?.days.find((d) => d.id === source.dayId);
  const activity = day?.activities.find((a) => a.id === source.activityId);
  if (query.isPending) return <ActivityIndicator accessibilityLabel={t.loading} />;
  if (query.isError || !day || !activity || !query.data?.activityExpenses)
    return (
      <>
        <Notice tone="danger">
          {query.isError ? errorMessage(query.error, t) : activityExpenseMessages[locale].missing}
        </Notice>
        <Action label={t.retry} busy={query.isFetching} onPress={() => void query.refresh()} />
        {!query.isError && (
          <Action
            variant="secondary"
            label={t.addExpense}
            onPress={() =>
              router.replace({ pathname: '/trips/[id]/expenses/new', params: { id: props.tripId } })
            }
          />
        )}
      </>
    );
  return <DraftForm {...props} activity={activityExpenseDefaults(day, activity)} />;
}

/**
 * Add a currency expense with a confirmed split between chosen members: fill in, preview the backend's split,
 * confirm. Confirming freezes the request on the device before anything is sent; the entry engine
 * owns it from there, so closing this screen never loses or cancels it.
 */
export function NewExpenseScreen({ tripId, selection, source }: NewExpenseProps) {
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
      source={source}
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

function ScopedNewExpenseScreen({ tripId, selection, source }: NewExpenseProps) {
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
  const nextEntry = useRef<NewExpenseSaved | null>(null);
  const [previous, setPrevious] = useState<NewExpenseSaved | null>(null);
  const [failedRefreshId, setFailedRefreshId] = useState<string>();
  useEffect(() => {
    if (!previous) return;
    let active = true;
    void previous.refreshed.then((ok) => {
      if (active && !ok) setFailedRefreshId(previous.expense.id);
    });
    return () => {
      active = false;
    };
  }, [previous]);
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
    if (!busy) {
      await pending.refetch();
      if (nextEntry.current) {
        setPrevious(nextEntry.current);
        nextEntry.current = null;
      }
    }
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
          onAnother={() => {
            setPrevious(saved);
            setSaved(null);
          }}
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
    const formProps: ComponentProps<typeof DraftForm> = {
      scope: scope!,
      rememberTrip: selection !== 'automatic',
      tripId,
      options: options.data,
      refreshOptions: async () => {
        const result = await options.refetch({ throwOnError: true });
        if (!result.data) throw new Error('OPTIONS_UNAVAILABLE');
        return result.data;
      },
      onSubmitting: setBusy,
      onSaved: (result, another) => {
        if (another) nextEntry.current = result;
        else setSaved(result);
      },
      onBanner: setBanner,
      onUnconfirmed: (id, reason) => setReasons((all) => ({ ...all, [id]: reason })),
      onDenied: (error) => {
        // Hide the form immediately if preview discovers revoked access first.
        denyOptions(error);
        void options.refetch();
      },
    };
    return source && !previous ? (
      <ActivityDraft {...formProps} source={source} />
    ) : (
      <DraftForm {...formProps} />
    );
  })();

  return (
    <FormPage
      key={saved ? 'saved' : showPending ? 'pending' : (previous?.expense.id ?? 'form')}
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
      {previous && !saved && !denied && !showPending && (
        <Notice
          tone={failedRefreshId === previous.expense.id ? 'warning' : 'success'}
          announce="polite"
        >
          {previous.expense.description} ·{' '}
          {failedRefreshId === previous.expense.id ? t.savedRefreshFailed : t.savedTitle}
        </Notice>
      )}
      {banner === 'rejected' && !saved && <Notice tone="danger">{t.entryRejected}</Notice>}
      {banner === 'not-sent' && !saved && <Notice tone="danger">{t.entryNotSent}</Notice>}
      {body}
    </FormPage>
  );
}
