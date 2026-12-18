import { useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { Alert, type TextInputInstance } from 'react-native';
import { router } from 'expo-router';
import { referenceRatesSchema, type ExpenseOptions, type ReferenceRates } from '@/api/contracts';
import { ApiError } from '@/api/client';
import { baseCurrency } from '@/api/ledger';
import { usePalette } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { isAccessDenied } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { localDate } from '@/i18n/format';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { useMessages } from '@/i18n/useMessages';
import { useOnline } from '@/providers/useOnline';
import { isTwdQueueDraft } from '@/storage/expenseDrafts';
import { openMutationStore } from '@/storage/pendingExpenseDatabase';
import {
  confirmedFields,
  previewInputOf,
  previewKey,
  validateDraft,
  type DraftIssue,
  type ExpenseDraft,
} from './draft';
import type { DraftEditor } from './draftEditor';
import type { EntryOutcome, UnconfirmedReason } from './entry';
import { issueMessage } from './entryMessages';
import { useExpenseEntry, useExpenseQueue } from './entryProvider';
import { requestPreview } from './entryQueries';
import { addDays, isCalendarDate } from './input';
import {
  currentPreview,
  initialPreview,
  isPreviewing,
  isStalePreview,
  previewFailure,
  previewReducer,
} from './previewState';
import { expenseReadGuard, expenseReadWait } from './readGuard';
import { createMemberLabelIndex } from './rows';
import { saveBeforeTripSwitch } from './tripSwitch';

export type NewExpenseSaved = Extract<EntryOutcome, { kind: 'saved' }>;
export type NewExpenseBanner = 'rejected' | 'not-sent' | null;

export interface NewExpenseFormProps {
  tripId: string;
  localOnly?: boolean;
  rememberTrip?: boolean;
  options: ExpenseOptions;
  refreshOptions: () => Promise<ExpenseOptions>;
  onSubmitting: (submitting: boolean) => void | Promise<void>;
  onSaved: (saved: NewExpenseSaved, another: boolean) => void;
  onBanner: (banner: NewExpenseBanner) => void;
  onUnconfirmed: (clientRequestId: string, reason: UnconfirmedReason) => void;
  onDenied: (error: unknown) => void;
}

export interface EntryFormProps extends NewExpenseFormProps {
  editor: DraftEditor;
  draft: ExpenseDraft;
  saveStatus: 'saving' | 'saved' | 'failed';
}

export function useNewExpenseEntryController({
  tripId,
  localOnly = false,
  options,
  refreshOptions,
  onSubmitting,
  onSaved,
  onBanner,
  onUnconfirmed,
  onDenied,
  editor,
  draft,
  saveStatus,
}: EntryFormProps) {
  const t = useMessages(baseCurrency(options));
  const p = usePalette();
  const f = useDisplayFormat(baseCurrency(options));
  const online = useOnline();
  const { user } = useAuth();
  const { entry, scope, manager } = useExpenseEntry();
  const switchVersion = manager.getSignInVersion();
  const switchPrompt = useRef(false);
  const [switchFailed, setSwitchFailed] = useState(false);
  const { queue } = useExpenseQueue();
  const { catalog } = useDraftCatalog();
  const [rates, setRates] = useState<ReferenceRates | null>(null);
  const [rateError, setRateError] = useState(false);
  const [rateRequest, setRateRequest] = useState<number | null>(null);
  const rateLoading = rateRequest !== null;
  const rateTicket = useRef(0);
  const readDeadline = useRef(0);
  const [readStorageFailed, setReadStorageFailed] = useState(false);
  const [queueError, setQueueError] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [previews, dispatch] = useReducer(previewReducer, initialPreview);
  const [submitting, setSubmitting] = useState(false);
  const tickets = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const amountInput = useRef<TextInputInstance>(null);
  const dateInput = useRef<TextInputInstance>(null);
  // Reopened forms must attach their own accessory rather than reuse a recycled native view's ID.
  const amountAccessoryId = `new-expense-amount-${useId()}`;

  const issues = validateDraft(draft, options);
  const request = previewInputOf(draft, options);
  const key = request ? previewKey(request) : null;
  // A preview counts only while the amount and members still match what it was computed for.
  const current = currentPreview(previews, key);
  const stale = isStalePreview(previews, key);
  const previewing = isPreviewing(previews, key);
  const previewError = previewFailure(previews, key);

  // Any change to the amount or members throws the preview away and cancels a request in flight.
  const reset = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    dispatch({ type: 'clear', ticket: ++tickets.current });
  };

  const edit = (patch: Partial<ExpenseDraft>) => {
    rateTicket.current++;
    setRateRequest(null);
    reset();
    editor.edit({ ...editor.getSnapshot().record!.input, ...patch });
  };

  const message = (field: DraftIssue['field']) => {
    const found = attempted ? issues.find((entryIssue) => entryIssue.field === field) : undefined;
    if (
      found?.field === 'amount' &&
      found.code === 'tooLarge' &&
      (draft.currency ?? 'TWD') !== baseCurrency(options)
    )
      return t.foreignAmountTooLarge;
    return found ? issueMessage(found, t) : undefined;
  };

  const labels = useMemo(
    () => createMemberLabelIndex(options.members, [], user?.id, t),
    [options.members, user?.id, t]
  );
  const memberLabel = (id: string | null, name: string) => labels.label({ id, name });

  useEffect(
    () => () => {
      inFlight.current?.abort();
      rateTicket.current++;
    },
    []
  );
  useEffect(() => {
    // Reconnection must never unlock a preview made before the connection was lost.
    if (!online || localOnly) {
      rateTicket.current++;
      inFlight.current?.abort();
      inFlight.current = null;
      dispatch({ type: 'clear', ticket: ++tickets.current });
    }
  }, [online, localOnly]);

  async function guard() {
    if (!scope) throw new ApiError('CANCELLED');
    const beforeSend = await expenseReadGuard(
      manager,
      catalog,
      scope,
      tripId,
      readDeadline.current
    );
    setReadStorageFailed(false);
    return beforeSend;
  }

  async function rememberLimit(error: unknown) {
    const until = expenseReadWait(error);
    if (scope && until) {
      readDeadline.current = Math.max(readDeadline.current, until);
      try {
        await (await openMutationStore()).pause(scope, readDeadline.current);
      } catch {
        setReadStorageFailed(true);
      }
    }
  }

  const runPreview = async (candidate = draft) => {
    const request = previewInputOf(candidate, options);
    setAttempted(true);
    onBanner(null);
    if (
      localOnly ||
      manager.getSnapshot().status !== 'signedIn' ||
      !online ||
      !request ||
      !scope ||
      validateDraft(candidate, options).length > 0 ||
      submitting
    )
      return;
    inFlight.current?.abort();
    const controller = (inFlight.current = new AbortController());
    const ticket = ++tickets.current;
    const revision = editor.getSnapshot().record?.revision;
    let requestKey = previewKey(request);
    dispatch({ type: 'start', ticket, key: requestKey });
    try {
      // Always recheck authorization, members and categories before producing a new preview.
      const beforeSend = await guard();
      beforeSend();
      if (controller.signal.aborted) return;
      const fresh = await refreshOptions();
      if (controller.signal.aborted || revision !== editor.getSnapshot().record?.revision) return;
      const freshInput = previewInputOf(candidate, fresh);
      if (!freshInput || validateDraft(candidate, fresh).length > 0) {
        dispatch({ type: 'abandon', ticket });
        return;
      }
      requestKey = previewKey(freshInput);
      dispatch({ type: 'start', ticket, key: requestKey });
      const value = await requestPreview(
        manager,
        scope.accountId,
        tripId,
        freshInput,
        controller.signal,
        beforeSend
      );
      beforeSend();
      confirmedFields(candidate, fresh, value);
      dispatch({ type: 'resolve', ticket, key: requestKey, value });
    } catch (error) {
      if (controller.signal.aborted) {
        dispatch({ type: 'abandon', ticket });
        return;
      }
      await rememberLimit(error);
      dispatch({ type: 'reject', ticket, key: requestKey, error });
      if (isAccessDenied(error)) onDenied(error);
    }
  };

  function chooseShortcut(description: string, category: ExpenseDraft['category']) {
    if (sending.current || !options.categories.includes(category)) return;
    edit({ description, category });
    // The editor publishes synchronously. Preview the new selection, never the previous render.
    const next = editor.getSnapshot().record?.input;
    if (next && !localOnly && online && !validateDraft(next, options).length) void runPreview(next);
  }

  const enqueue = async () => {
    setAttempted(true);
    if (
      !isTwdQueueDraft(draft) ||
      sending.current ||
      !scope ||
      issues.length ||
      saveStatus !== 'saved'
    )
      return;
    const identity = manager.getSnapshot();
    if (!['signedIn', 'local'].includes(identity.status) || identity.user?.id !== scope.accountId)
      return;
    sending.current = true;
    setSubmitting(true);
    setQueueError(false);
    reset();
    try {
      const stored = await editor.flush();
      await queue.enqueue(stored, options);
      // The queue owns this source now. A new draft starts only when the user returns.
      editor.close();
      router.replace('/queue');
    } catch {
      setQueueError(true);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  const loadRates = async () => {
    if (localOnly || !online || !scope || submitting || rateLoading) return;
    const ticket = ++rateTicket.current;
    const revision = editor.getSnapshot().record?.revision;
    setRateRequest(ticket);
    setRates(null);
    setRateError(false);
    try {
      const beforeSend = await guard();
      beforeSend();
      const value = await manager.requestAs(
        scope.accountId,
        `/trips/${encodeURIComponent(tripId)}/exchange-rates`,
        referenceRatesSchema,
        { beforeSend }
      );
      beforeSend();
      if (ticket !== rateTicket.current || revision !== editor.getSnapshot().record?.revision)
        return;
      if (baseCurrency(value) !== baseCurrency(options))
        throw new ApiError('LEDGER_CURRENCY_MISMATCH');
      setRates(value);
    } catch (error) {
      if (ticket !== rateTicket.current) return;
      await rememberLimit(error);
      setRateError(true);
      if (isAccessDenied(error)) onDenied(error);
    } finally {
      setRateRequest((currentReq) => (currentReq === ticket ? null : currentReq));
    }
  };

  const confirm = async (another = false) => {
    if (
      localOnly ||
      manager.getSnapshot().status !== 'signedIn' ||
      !online ||
      sending.current ||
      !current ||
      editor.getSnapshot().record?.input !== draft ||
      !scope
    )
      return;
    sending.current = true;
    setSubmitting(true);
    onSubmitting(true);
    onBanner(null);
    try {
      const beforeSend = await guard();
      beforeSend();
      const stored = await editor.flush();
      beforeSend();
      const storedRequest = previewInputOf(stored.input, options);
      if (!storedRequest || previewKey(storedRequest) !== key) throw new Error('STALE_PREVIEW');
      const outcome = await entry.submit(
        scope,
        tripId,
        confirmedFields(stored.input, options, current),
        stored,
        beforeSend
      );
      if (outcome.kind === 'saved' || outcome.kind === 'unconfirmed' || outcome.kind === 'blocked')
        editor.close();
      if (outcome.kind === 'saved') onSaved(outcome, another && !outcome.differs);
      else if (outcome.kind === 'unconfirmed')
        onUnconfirmed(outcome.clientRequestId, outcome.reason);
      else if (outcome.kind === 'rejected') {
        dispatch({ type: 'clear', ticket: ++tickets.current });
        onBanner('rejected');
        await editor.initialize(true);
      } else if (outcome.kind === 'not-sent') onBanner('not-sent');
    } catch {
      // Nothing was sent when local persistence or draft/preview validation failed.
      onBanner('not-sent');
      dispatch({ type: 'clear', ticket: ++tickets.current });
    } finally {
      await onSubmitting(false);
      sending.current = false;
      setSubmitting(false);
    }
  };

  const openSwitchTripPrompt = () => {
    if (sending.current || switchPrompt.current) return;
    const version = switchVersion;
    const access = scope ? catalog.captureAccess(scope) : null;
    const isCurrent = () => {
      try {
        access?.(tripId);
      } catch {
        return false;
      }
      return (
        !!scope &&
        manager.getSignInVersion() === version &&
        manager.getSnapshot().user?.id === scope.accountId &&
        ['signedIn', 'local'].includes(manager.getSnapshot().status) &&
        catalog.isVisible(scope, tripId)
      );
    };
    if (!isCurrent()) return;
    switchPrompt.current = true;
    Alert.alert(
      t.leaveFormTitle,
      t.switchTripHint,
      [
        {
          text: t.stayForm,
          style: 'cancel',
          onPress: () => {
            switchPrompt.current = false;
          },
        },
        {
          text: t.saveAndSwitch,
          onPress: () => {
            switchPrompt.current = false;
            if (sending.current || !isCurrent()) return;
            sending.current = true;
            setSwitchFailed(false);
            setSubmitting(true);
            onSubmitting(true);
            void saveBeforeTripSwitch(editor, isCurrent)
              .then((saved) => {
                const latest = editor.getSnapshot();
                if (
                  !isCurrent() ||
                  latest.status !== 'saved' ||
                  latest.record?.draftId !== saved.draftId ||
                  latest.record.revision !== saved.revision
                )
                  throw new Error('DRAFT_CHANGED');
                router.replace({
                  pathname: '/record',
                  params: {
                    manual: '1',
                    returnTrip: tripId,
                    returnLocal: localOnly ? '1' : undefined,
                  },
                });
              })
              .catch(() => {
                if (isCurrent()) setSwitchFailed(true);
              })
              .finally(() => {
                sending.current = false;
                setSubmitting(false);
                void onSubmitting(false);
              });
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          switchPrompt.current = false;
        },
      }
    );
  };

  const toggleMember = (id: string) => {
    reset();
    edit({
      memberIds: draft.memberIds.includes(id)
        ? draft.memberIds.filter((memberId) => memberId !== id)
        : [...draft.memberIds, id],
    });
  };

  const shiftDate = (days: number) =>
    edit({ date: addDays(isCalendarDate(draft.date) ? draft.date : localDate(), days) });

  const clearLoadedRates = () => {
    setRates(null);
    setRateError(false);
  };

  const missingMembers = draft.memberIds.filter(
    (id) => !options.members.some((member) => member.id === id)
  );

  return {
    tripId,
    scope,
    userId: user?.id,
    t,
    p,
    f,
    online,
    localOnly,
    options,
    editor,
    draft,
    saveStatus,
    issues,
    current,
    stale,
    previewing,
    previewError,
    rates,
    rateError,
    rateLoading,
    switchFailed,
    readStorageFailed,
    queueError,
    attempted,
    submitting,
    locked: submitting,
    missingMembers,
    amountInput,
    dateInput,
    amountAccessoryId,
    reset,
    edit,
    message,
    memberLabel,
    clearLoadedRates,
    chooseShortcut,
    runPreview,
    enqueue,
    loadRates,
    confirm,
    openSwitchTripPrompt,
    toggleMember,
    shiftDate,
  };
}

export type NewExpenseEntryController = ReturnType<typeof useNewExpenseEntryController>;
