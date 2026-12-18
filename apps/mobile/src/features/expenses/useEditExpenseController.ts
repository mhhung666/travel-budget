import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Keyboard, type TextInputInstance } from 'react-native';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { expenseEditContextSchema, type ExpenseEditContext } from '@/api/contracts';
import { ApiError } from '@/api/client';
import { baseCurrency } from '@/api/ledger';
import { usePalette } from '@/components/ui';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useTripEntry } from '@/features/tripEntry/provider';
import { useDisplayFormat } from '@/i18n/useDisplayFormat';
import { useMessages } from '@/i18n/useMessages';
import { useOnline } from '@/providers/useOnline';
import { openMutationStore } from '@/storage/pendingExpenseDatabase';
import { refreshTripData } from './entryQueries';
import { isCalendarDate, parseAmount, parseRate } from './input';
import {
  canRecalculate,
  editFields,
  prepareEdit,
  rebaseEditFields,
  type EditFields,
  type EditMode,
  type PreparedEdit,
} from './maintenance';
import { expenseReadGuard, expenseReadWait } from './readGuard';
import { categoryLabel, createMemberLabelIndex, expenseMembers } from './rows';

export interface EditExpenseScreenProps {
  tripId: string;
  expenseId: string;
  remove?: boolean;
  source?: string;
}

export function useEditExpenseController({
  tripId,
  expenseId,
  remove = false,
  source,
}: EditExpenseScreenProps) {
  const { entry, scope, manager } = useTripEntry();
  const { catalog } = useDraftCatalog();
  const client = useQueryClient();
  const p = usePalette();
  const amountAccessoryId = `expense-maintain-amount-${useId()}`;
  const online = useOnline();
  const navigation = useNavigation();
  const [context, setContext] = useState<ExpenseEditContext | null>(null);
  const t = useMessages(baseCurrency(context));
  const f = useDisplayFormat(baseCurrency(context));
  const [latest, setLatest] = useState<ExpenseEditContext | null>(null);
  const [fields, setFields] = useState<EditFields | null>(null);
  const [mode, setMode] = useState<EditMode>('basic');
  const [prepared, setPrepared] = useState<PreparedEdit | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [completed, setCompleted] = useState<PreparedEdit | null>(null);
  const [hidden, setHidden] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const flight = useRef(false);
  const generation = useRef(0);
  const inputGeneration = useRef(0);
  const first = useRef<TextInputInstance>(null);
  const date = useRef<TextInputInstance>(null);
  const amount = useRef<TextInputInstance>(null);
  const rate = useRef<TextInputInstance>(null);
  const unsavedWait = useRef(0);
  const dirty =
    !!context && !!fields && JSON.stringify(fields) !== JSON.stringify(editFields(context));

  usePreventRemove(dirty && !pending && !done && !busy, ({ data }) =>
    Alert.alert(t.leaveFormTitle, t.unsavedTrip, [
      { text: t.stayForm, style: 'cancel' },
      { text: t.leaveForm, style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ])
  );

  const guard = useCallback(
    async (allowHidden = false) => {
      if (!scope) throw new ApiError('CANCELLED');
      const beforeSend = await expenseReadGuard(
        manager,
        catalog,
        scope,
        tripId,
        unsavedWait.current,
        allowHidden
      );
      beforeSend();
      return beforeSend;
    },
    [scope, manager, catalog, tripId]
  );

  const fail = async (failure: unknown, active: () => boolean) => {
    if (!active()) return;
    const wait = expenseReadWait(failure);
    if (wait && scope) {
      unsavedWait.current = Math.max(unsavedWait.current, wait);
      await (await openMutationStore()).pause(scope, unsavedWait.current).catch(() => undefined);
    }
    if (!active()) return;
    if (isAccessDenied(failure)) {
      setHidden(true);
      if (failure instanceof ApiError && failure.code === 'NOT_FOUND' && scope)
        await catalog.deny(scope, tripId).catch(() => undefined);
    }
    if (active()) setError(errorMessage(failure, t));
  };

  const load = useCallback(async () => {
    const v = ++generation.current;
    if (!scope) return;
    setBusy(true);
    setPrepared(null);
    try {
      const beforeSend = await guard(true);
      const read = await manager.requestAs(
        scope.accountId,
        `/trips/${tripId}/expenses/${expenseId}/edit-context`,
        expenseEditContextSchema,
        { beforeSend }
      );
      beforeSend();
      if (v !== generation.current) return;
      if (!catalog.isVisible(scope, tripId))
        await catalog.rememberOptions(scope, tripId, read.options);
      beforeSend();
      if (v !== generation.current) return;
      setContext(read);
      const initial = editFields(read);
      let initialMode: EditMode = 'basic';
      if (source) {
        const previous = await (await openMutationStore()).get(scope, source);
        if (
          previous?.status === 'completed' &&
          previous.result?.status === 'rejected' &&
          previous.payload?.operation === 'expense.update' &&
          previous.payload.tripId === tripId &&
          previous.payload.expenseId === expenseId
        ) {
          const { changes } = previous.payload.body;
          if (changes.description !== undefined) initial.description = changes.description;
          if (changes.category !== undefined) initial.category = changes.category;
          if (changes.date !== undefined) initial.date = changes.date;
          if ('itinerary_activity' in changes) initial.activityLink = changes.itinerary_activity;
          if (
            (previous.payload.body.mode === 'equal' && canRecalculate(read)) ||
            previous.payload.body.mode === 'split'
          ) {
            initial.amountText = String(previous.payload.body.changes.original_amount);
            // Missing fields are the frozen legacy TWD operation, never the current expense rate.
            initial.currency = previous.payload.body.changes.currency ?? 'TWD';
            initial.rateText = String(previous.payload.body.changes.exchange_rate ?? 1);
            initial.payerId = previous.payload.body.changes.payer_id;
            initial.memberIds = previous.payload.body.changes.splits.map((s) => s.user_id);
            initialMode = previous.payload.body.mode;
            if (previous.payload.body.mode === 'split') {
              const { split, splits } = previous.payload.body.changes;
              initial.splitMode = split.mode;
              if (split.mode !== 'equal')
                initial.splitValues = {
                  [split.mode]: Object.fromEntries(
                    splits.map((s, i) => [
                      s.user_id,
                      split.values[i] === null ? '' : String(split.values[i]),
                    ])
                  ),
                };
            }
          }
        }
      }
      beforeSend();
      if (v !== generation.current) return;
      setFields(initial);
      setLatest(null);
      setError('');
      setHidden(false);
      setMode(initialMode);
    } catch (failure) {
      await fail(failure, () => v === generation.current);
    } finally {
      if (v === generation.current) setBusy(false);
    }
    // fail reads the current localization only; reads themselves are scoped and guarded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, guard, manager, tripId, expenseId, source]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current++;
      };
    }, [load])
  );

  useEffect(() => {
    const invalidate = () => {
      inputGeneration.current++;
      setPrepared(null);
    };
    const unsubscribe = onlineManager.subscribe((connected) => {
      if (!connected) invalidate();
    });
    const lifecycle = AppState.addEventListener('change', (state) => {
      if (state !== 'active') invalidate();
    });
    return () => {
      unsubscribe();
      lifecycle.remove();
    };
  }, []);

  const change = (patch: Partial<EditFields>) => {
    inputGeneration.current++;
    setPrepared(null);
    setFields((old) => (old ? { ...old, ...patch } : old));
  };

  const selectMode = (nextMode: EditMode) => {
    inputGeneration.current++;
    setMode(nextMode);
    setPrepared(null);
  };

  const adoptLatest = () => {
    if (!context || !fields || !latest) return;
    inputGeneration.current++;
    setFields(rebaseEditFields(context, fields, latest, mode));
    setContext(latest);
    setLatest(null);
    setPrepared(null);
    setError('');
    if (mode === 'equal' && !canRecalculate(latest)) setMode('basic');
  };

  const refreshAfterSave = () => {
    if (!scope) return;
    setBusy(true);
    void refreshTripData(
      client,
      scope.environment,
      scope.accountId,
      tripId,
      remove ? expenseId : undefined
    )
      .then(() => setRefreshFailed(false))
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };

  const check = async () => {
    if (!context || !fields || !scope || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError('');
    setPrepared(null);
    const v = generation.current;
    const inputVersion = inputGeneration.current;
    try {
      const beforeSend = await guard();
      const next = remove
        ? {
            context: await manager.requestAs(
              scope.accountId,
              `/trips/${tripId}/expenses/${expenseId}/edit-context`,
              expenseEditContextSchema,
              { beforeSend }
            ),
            changes: null,
            preview: null,
          }
        : await prepareEdit(
            (user, path, schema, options) => manager.requestAs(user, path, schema, options),
            scope.accountId,
            tripId,
            expenseId,
            context,
            fields,
            mode,
            beforeSend
          );
      beforeSend();
      if (v !== generation.current || inputVersion !== inputGeneration.current) return;
      if (
        next.context.revision !== context.revision ||
        baseCurrency(next.context) !== baseCurrency(context)
      ) {
        setLatest(next.context);
        setError(t.expenseChanged);
        setPrepared(null);
      } else if (!remove && !next.changes) setError(t.noExpenseChanges);
      else {
        Keyboard.dismiss();
        setPrepared(next);
      }
    } catch (failure) {
      if (failure instanceof ApiError)
        await fail(
          failure,
          () => v === generation.current && inputVersion === inputGeneration.current
        );
      else if (v === generation.current && inputVersion === inputGeneration.current) {
        setError(t.invalidExpenseEdit);
        if (!isCalendarDate(fields.date)) date.current?.focus();
        else if (
          mode !== 'basic' &&
          !parseAmount(fields.amountText, fields.currency, baseCurrency(context)).ok
        )
          amount.current?.focus();
        else if (mode !== 'basic' && !parseRate(fields.rateText)) rate.current?.focus();
        else first.current?.focus();
      }
    } finally {
      flight.current = false;
      if (v === generation.current) setBusy(false);
    }
  };

  const submit = async () => {
    if (!scope || !context || !prepared || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError('');
    const v = generation.current;
    const inputVersion = inputGeneration.current;
    try {
      const beforeSend = await guard();
      beforeSend();
      if (v !== generation.current || inputVersion !== inputGeneration.current) return;
      const outcome = remove
        ? await entry.confirm(scope, {
            operation: 'expense.delete',
            tripId,
            expenseId,
            body: { base_currency: baseCurrency(context), expected_revision: context.revision },
          })
        : await entry.confirm(scope, {
            operation: 'expense.update',
            tripId,
            expenseId,
            body: { ...prepared.changes!, expected_revision: context.revision },
          });
      if (v !== generation.current) return;
      if (outcome.kind === 'completed') {
        if (outcome.result.status === 'committed') {
          setDone(true);
          setCompleted(prepared);
          setPrepared(null);
          setRefreshFailed(outcome.refreshed === false);
        } else {
          setError(t.expenseChanged);
          setPrepared(null);
          const nextGuard = await guard();
          const current = await manager.requestAs(
            scope.accountId,
            `/trips/${tripId}/expenses/${expenseId}/edit-context`,
            expenseEditContextSchema,
            { beforeSend: nextGuard }
          );
          if (v === generation.current) setLatest(current);
        }
      } else if (outcome.kind === 'pending') {
        setPending(true);
        if (isAccessDenied(outcome.error)) setHidden(true);
        setError(t.operationUnknown);
      } else setError(outcome.kind === 'blocked' ? t.operationBlocked : t.operationNotSent);
    } catch (failure) {
      await fail(failure, () => v === generation.current);
    } finally {
      flight.current = false;
      if (v === generation.current) setBusy(false);
    }
  };

  const categoryName = (value: string | null) => {
    const known = context?.options.categories.find((c) => c === value);
    return known ? categoryLabel(known, t) : (value ?? '—');
  };

  const labels = useMemo(
    () =>
      createMemberLabelIndex(
        context?.options.members,
        context ? expenseMembers(context.expense) : [],
        scope?.accountId,
        t
      ),
    [context, scope?.accountId, t]
  );
  const latestLabels = useMemo(
    () =>
      createMemberLabelIndex(
        latest?.options.members,
        latest ? expenseMembers(latest.expense) : [],
        scope?.accountId,
        t
      ),
    [latest, scope?.accountId, t]
  );

  const memberLabel = (id: string | null, name: string) => labels.label({ id, name });
  const back = () =>
    router.dismissTo(
      remove && done
        ? { pathname: '/trips/[id]/expenses', params: { id: tripId } }
        : { pathname: '/trips/[id]/expenses/[expenseId]', params: { id: tripId, expenseId } }
    );

  const canRenderForm =
    !!context && !!fields && !hidden && (!scope || catalog.isVisible(scope, tripId));

  return {
    tripId,
    remove,
    p,
    t,
    f,
    online,
    context,
    latest,
    fields,
    mode,
    prepared,
    error,
    busy,
    pending,
    done,
    completed,
    refreshFailed,
    canRenderForm,
    amountAccessoryId,
    first,
    date,
    amount,
    rate,
    labels,
    latestLabels,
    load,
    change,
    selectMode,
    adoptLatest,
    refreshAfterSave,
    check,
    submit,
    categoryName,
    memberLabel,
    back,
  };
}

export type EditExpenseController = ReturnType<typeof useEditExpenseController>;
