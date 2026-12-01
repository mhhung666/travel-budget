import { Platform } from 'react-native';
import { router } from 'expo-router';
import { FormPage } from '@/components/screen';
import { Action, Notice } from '@/components/ui';
import { TripContext } from '@/features/navigation/TripContext';
import {
  renderEditCompletedSection,
  renderEditFormSections,
  renderEditPreparedCard,
  renderLatestConflictCard,
} from './EditExpenseSections';
import { ExpenseBaseline } from './ExpenseBaseline';
import { useEditExpenseController, type EditExpenseScreenProps } from './useEditExpenseController';

export function EditExpenseScreen(props: EditExpenseScreenProps) {
  const c = useEditExpenseController(props);
  const {
    t,
    online,
    remove,
    busy,
    error,
    done,
    pending,
    canRenderForm,
    context,
    mode,
    prepared,
    latest,
  } = c;

  return (
    <FormPage
      title={remove ? t.deleteExpense : t.editExpense}
      backLabel={remove && done ? t.backToExpenses : t.backToExpense}
      backTestID="expense-maintain-back"
      busy={busy}
      onBack={c.back}
    >
      <TripContext tripId={props.tripId} />
      {!online && <Notice tone="warning">{t.offline}</Notice>}
      {Platform.OS === 'web' && <Notice>{t.nativeOnly}</Notice>}
      {!!error && <Notice tone="danger">{error}</Notice>}
      {done ? (
        renderEditCompletedSection(c)
      ) : pending ? (
        <Action label={t.pendingOperations} onPress={() => router.push('/trips/operations')} />
      ) : canRenderForm && context ? (
        <>
          <ExpenseBaseline
            expense={context.expense}
            category={c.categoryName(context.category)}
            labels={c.labels}
            full={remove}
          />
          {renderLatestConflictCard(c)}
          {remove ? (
            <Notice tone="warning">{t.deleteExpenseWarning}</Notice>
          ) : (
            renderEditFormSections(c)
          )}
          <Action
            testID="expense-maintain-preview"
            label={remove || mode === 'basic' ? t.reviewExpenseChangesAction : t.previewSplit}
            variant={prepared ? 'secondary' : 'primary'}
            busy={busy}
            disabled={!online || Platform.OS === 'web' || !!latest}
            onPress={() => void c.check()}
          />
          {renderEditPreparedCard(c)}
        </>
      ) : (
        <Action label={t.retry} busy={busy} disabled={!online} onPress={() => void c.load()} />
      )}
    </FormPage>
  );
}
