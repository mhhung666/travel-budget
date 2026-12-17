import { useEffect, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Action, Copy, Notice, Title, usePalette } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useMessages } from '@/i18n/useMessages';
import { openLastExpenseTripStore } from '@/storage/expenseTripPreference';
import type { PendingScope } from '@/storage/pendingExpenses';
import { typography } from '@/theme/tokens';
import { EntryForm } from './EntryForm';
import { useExpenseDraft } from './useExpenseDraft';
import type { NewExpenseFormProps } from './useNewExpenseEntryController';

export function DraftForm(
  props: NewExpenseFormProps & {
    scope: PendingScope;
    activity?: import('@travel-budget/contracts').ActivityExpenseDefaults;
  }
) {
  const { manager } = useAuth();
  const { catalog } = useDraftCatalog();
  const version = manager.getSignInVersion();
  const remembered = useRef(false);
  const t = useMessages();
  const p = usePalette();
  const { editor, state } = useExpenseDraft(
    props.scope,
    props.tripId,
    props.options,
    props.activity
  );
  useEffect(() => {
    if (!props.rememberTrip || remembered.current || state.phase !== 'editing') return;
    remembered.current = true;
    let active = true;
    const access = catalog.captureAccess(props.scope);
    const current = () => {
      try {
        access(props.tripId);
      } catch {
        return false;
      }
      return (
        active &&
        manager.getSignInVersion() === version &&
        manager.getSnapshot().user?.id === props.scope.accountId &&
        ['signedIn', 'local'].includes(manager.getSnapshot().status) &&
        catalog.isVisible(props.scope, props.tripId)
      );
    };
    void openLastExpenseTripStore()
      .then((store) => store.write(props.scope, props.tripId, current))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [state.phase, props.rememberTrip, props.scope, props.tripId, manager, version, catalog]);
  const switchStored = (
    <Action
      variant="ghost"
      label={t.switchTrip}
      testID="new-expense-switch-trip"
      onPress={() => {
        if (
          manager.getSignInVersion() !== version ||
          manager.getSnapshot().user?.id !== props.scope.accountId ||
          !['signedIn', 'local'].includes(manager.getSnapshot().status)
        )
          return;
        router.replace({
          pathname: '/record',
          params: {
            manual: '1',
            returnTrip: props.tripId,
            returnLocal: props.localOnly ? '1' : undefined,
          },
        });
      }}
    />
  );
  if (state.phase === 'loading') return <ActivityIndicator accessibilityLabel={t.loading} />;
  if (state.phase === 'error')
    return (
      <>
        {switchStored}
        <Notice tone="danger">{t.draftLoadFailed}</Notice>
        <Action
          label={t.retry}
          testID="draft-load-retry"
          onPress={() => void editor.initialize()}
        />
      </>
    );
  if (state.phase === 'choice')
    return (
      <>
        {switchStored}
        <Title>{t.draftFound}</Title>
        {state.record && (
          <Copy>
            {[
              state.record.input.description,
              state.record.input.amountText &&
                `${state.record.input.currency ?? 'TWD'} ${state.record.input.amountText}`,
              state.record.input.date,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Copy>
        )}
        <Copy>{t.draftResumeHint}</Copy>
        {state.discardFailed && <Notice tone="danger">{t.draftDiscardFailed}</Notice>}
        <Action label={t.draftRestore} testID="draft-restore" onPress={editor.restore} />
        <Action
          secondary
          label={t.draftDiscard}
          testID="draft-discard"
          onPress={() => void editor.discard()}
        />
      </>
    );
  return (
    <>
      <View testID="draft-save-status">
        {state.status === 'failed' ? (
          <Notice tone="danger" role="alert" announce="polite">
            {t.draftSaveFailed}
          </Notice>
        ) : (
          <Text
            role="status"
            accessibilityLiveRegion="none"
            style={[typography.label, { color: p.muted }]}
          >
            {state.status === 'saving' ? t.draftSavingBrief : t.draftSavedBrief}
          </Text>
        )}
      </View>
      {state.status === 'failed' && (
        <Action
          secondary
          label={t.retry}
          testID="draft-save-retry"
          onPress={() => void editor.flush().catch(() => undefined)}
        />
      )}
      {state.discardFailed && <Notice tone="danger">{t.draftDiscardFailed}</Notice>}
      <EntryForm {...props} editor={editor} draft={state.record!.input} saveStatus={state.status} />
    </>
  );
}
