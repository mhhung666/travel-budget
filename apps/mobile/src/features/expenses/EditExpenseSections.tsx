import { ExpenseActivity } from './ExpenseActivity';
import { Keyboard, Platform, View } from 'react-native';
import { baseCurrency } from '@/api/ledger';
import { iosKeyboardAccessory } from '@/components/keyboardAccessory';
import {
  Action,
  Card,
  Chip,
  Copy,
  DetailRow,
  Notice,
  Section,
  TextField,
  Title,
} from '@/components/ui';
import { spacing } from '@/theme/tokens';
import { currencyDefaults, draftCurrencies } from './draft';
import { ExpenseFormSection, ExpenseMemberSelection } from './ExpenseFormParts';
import { canRecalculate, canSplitEdit, editDraft } from './maintenance';
import { categoryLabel } from './rows';
import { SplitFields } from './SplitFields';
import { splitLabel } from './splitInput';
import type { EditExpenseController } from './useEditExpenseController';

export function renderEditCompletedSection(c: EditExpenseController) {
  const { t, f, remove, completed, refreshFailed, busy, online } = c;
  const changes = completed?.changes?.changes;
  const savedLink =
    changes && 'itinerary_activity' in changes ? changes.itinerary_activity : undefined;
  return (
    <>
      <Notice tone={refreshFailed ? 'warning' : 'success'} announce="polite">
        {refreshFailed ? t.savedRefreshFailed : t.operationDone}
      </Notice>
      {!remove && completed && (
        <Card testID="expense-maintain-saved">
          <Title>{t.savedTitle}</Title>
          <DetailRow
            label={t.expenseDescription}
            value={completed.changes?.changes.description ?? completed.context.expense.description}
          />
          <DetailRow
            label={t.date}
            value={f.date(completed.changes?.changes.date ?? completed.context.expense.date)}
          />
          {savedLink !== undefined && (
            <ExpenseActivity tripId={c.tripId} activityId={savedLink?.activityId} />
          )}
          <DetailRow
            label={t.amountTwd}
            value={f.money(completed.preview?.amount ?? completed.context.expense.amount)}
          />
          <DetailRow
            label={t.originalAmount}
            value={f.originalAmount(
              completed.preview
                ? (completed.preview.originalAmount ?? completed.preview.amount)
                : completed.context.expense.originalAmount,
              completed.preview
                ? (completed.preview.currency ?? 'TWD')
                : completed.context.expense.currency
            )}
          />
          <DetailRow
            label={t.exchangeRate}
            value={String(
              completed.preview
                ? (completed.preview.exchangeRate ?? 1)
                : completed.context.expense.exchangeRate
            )}
          />
          {(completed.preview?.splits ?? completed.context.expense.splits).map((s, i) => (
            <DetailRow
              key={i}
              label={c.memberLabel(s.userId, s.displayName)}
              value={f.money(s.shareAmount)}
            />
          ))}
        </Card>
      )}
      {refreshFailed && (
        <Action label={t.refresh} busy={busy} disabled={!online} onPress={c.refreshAfterSave} />
      )}
      <Action label={remove ? t.backToExpenses : t.backToExpense} onPress={c.back} />
    </>
  );
}

export function renderLatestConflictCard(c: EditExpenseController) {
  const { t, f, latest, latestLabels } = c;
  if (!latest) return null;
  return (
    <Card>
      <Title>{t.latestExpense}</Title>
      <DetailRow label={t.expenseDescription} value={latest.expense.description} />
      <DetailRow label={t.date} value={f.date(latest.expense.date)} />
      <DetailRow label={t.amountTwd} value={f.money(latest.expense.amount)} />
      <DetailRow
        label={t.originalAmount}
        value={f.originalAmount(latest.expense.originalAmount, latest.expense.currency)}
      />
      <DetailRow label={t.exchangeRate} value={String(latest.expense.exchangeRate)} />
      {latest.capabilities.activityLink && (
        <ExpenseActivity tripId={c.tripId} activityId={latest.expense.activityId} />
      )}
      {latest.expense.splits.map((s, i) => (
        <DetailRow
          key={i}
          label={latestLabels.label({ id: s.userId, name: s.displayName })}
          value={f.money(s.shareAmount)}
        />
      ))}
      <Action testID="expense-maintain-latest" label={t.useLatestExpense} onPress={c.adoptLatest} />
      <Action secondary label={t.reloadExpense} onPress={() => void c.load()} />
    </Card>
  );
}

export function renderEditFormSections(c: EditExpenseController) {
  const { t, p, busy, error, mode, context, fields, amountAccessoryId } = c;
  if (!context || !fields) return null;
  const basicHint = context.capabilities.activityLink
    ? t.basicExpenseActivityHint
    : t.basicExpenseHint;
  return (
    <>
      <ExpenseFormSection title={t.expenseEditScope} testID="expense-maintain-scope">
        <Notice>
          {mode === 'basic' ? basicHint : mode === 'split' ? t.newSplitHint : t.equalExpenseHint}
        </Notice>
        <Chip
          testID="expense-maintain-basic"
          label={t.basicExpense}
          selected={mode === 'basic'}
          disabled={busy}
          onPress={() => c.selectMode('basic')}
        />
        {(canSplitEdit(context) && mode !== 'equal') || mode === 'split' ? (
          <Chip
            testID="expense-maintain-resplit"
            label={t.resplitExpense}
            selected={mode === 'split'}
            disabled={busy}
            onPress={() => c.selectMode('split')}
          />
        ) : (
          <Chip
            testID="expense-maintain-equal"
            label={t.equalExpense}
            selected={mode === 'equal'}
            disabled={busy || !canRecalculate(context)}
            onPress={() => c.selectMode('equal')}
          />
        )}
        {!canRecalculate(context) && !canSplitEdit(context) && <Notice>{t.expenseWebOnly}</Notice>}
      </ExpenseFormSection>
      {mode !== 'basic' && (
        <>
          <View testID="expense-maintain-money" style={{ gap: spacing.compact }}>
            <TextField
              testID="expense-maintain-amount"
              inputRef={c.amount}
              label={
                fields.currency === baseCurrency(context)
                  ? t.amountTwd
                  : `${t.originalAmount} (${fields.currency})`
              }
              kind="amount"
              placeholder="0"
              accessibilityHint={t.amountHint}
              returnKeyType="done"
              onSubmitEditing={Keyboard.dismiss}
              inputAccessoryViewID={amountAccessoryId}
              autoCorrect={false}
              value={fields.amountText}
              editable={!busy}
              keyboardType="decimal-pad"
              onChangeText={(amountText) => c.change({ amountText })}
            />
            <Notice>{t.editCurrencyHint}</Notice>
            <Section title={t.expenseCurrency}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
                {draftCurrencies(context.options, { ...fields, category: 'other' }).map(
                  (currency) => (
                    <Chip
                      key={currency}
                      testID={`expense-maintain-currency-${currency}`}
                      label={currency}
                      selected={fields.currency === currency}
                      disabled={busy}
                      onPress={() => {
                        if (currency === fields.currency) return;
                        c.change({
                          currency,
                          rateText:
                            currency === context.expense.currency
                              ? String(context.expense.exchangeRate)
                              : (currencyDefaults(context.options, currency).rateText ?? ''),
                        });
                      }}
                    />
                  )
                )}
              </View>
            </Section>
            <Copy>{t.expenseRateHint}</Copy>
            {fields.currency !== baseCurrency(context) && (
              <TextField
                testID="expense-maintain-rate"
                inputRef={c.rate}
                label={t.exchangeRate}
                value={fields.rateText}
                editable={!busy}
                autoCorrect={false}
                keyboardType="decimal-pad"
                returnKeyType="next"
                inputAccessoryViewID={amountAccessoryId}
                onSubmitEditing={() => c.amount.current?.focus()}
                onChangeText={(rateText) => c.change({ rateText })}
              />
            )}
          </View>
          {iosKeyboardAccessory({
            nativeID: amountAccessoryId,
            testID: 'expense-maintain-keyboard-done',
            label: t.done,
            palette: p,
          })}
        </>
      )}
      <ExpenseFormSection title={t.expenseDetails} testID="expense-maintain-details-form">
        <TextField
          testID="expense-maintain-description"
          inputRef={c.first}
          label={t.expenseDescription}
          multiline
          submitBehavior="submit"
          value={fields.description}
          editable={!busy}
          onChangeText={(description) => c.change({ description })}
          returnKeyType="next"
          onSubmitEditing={() => c.date.current?.focus()}
        />
        <Section title={t.category}>
          <Copy>{c.categoryName(fields.category)}</Copy>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
            {context.options.categories.map((category) => (
              <Chip
                key={category}
                label={categoryLabel(category, t)}
                selected={fields.category === category}
                disabled={busy}
                onPress={() => c.change({ category })}
              />
            ))}
          </View>
        </Section>
        <TextField
          testID="expense-maintain-date"
          inputRef={c.date}
          label={t.date}
          value={fields.date}
          editable={!busy}
          onChangeText={(date) => c.change({ date })}
          autoCapitalize="none"
          placeholder={t.dateFormatHint}
          returnKeyType="done"
          onSubmitEditing={Keyboard.dismiss}
        />
        {context.capabilities.activityLink && (
          <ExpenseActivity
            tripId={c.tripId}
            activityId={context.expense.activityId}
            selection={fields.activityLink}
            disabled={busy}
            onSelect={(activityLink) => c.change({ activityLink })}
          />
        )}
      </ExpenseFormSection>
      {mode !== 'basic' && (
        <ExpenseFormSection title={t.expensePaymentSplit} testID="expense-maintain-payment">
          <ExpenseMemberSelection
            testID="expense-maintain-members-toggle"
            t={t}
            disabled={busy}
            needsAttention={
              fields.memberIds.some((id) => !context.options.members.some((m) => m.id === id)) ||
              !context.options.members.some((m) => m.id === fields.payerId) ||
              fields.memberIds.length === 0
            }
            count={fields.memberIds.length}
            payer={c.memberLabel(
              fields.payerId,
              context.options.members.find((m) => m.id === fields.payerId)?.displayName ??
                (fields.payerId === context.expense.payerId ? context.expense.payerName : '')
            )}
          >
            <Section title={t.paidBy}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
                {context.options.members.map((m) => (
                  <Chip
                    key={m.id}
                    testID={`expense-maintain-payer-${m.id}`}
                    label={c.memberLabel(m.id, m.displayName)}
                    selected={fields.payerId === m.id}
                    disabled={busy}
                    onPress={() => c.change({ payerId: m.id })}
                  />
                ))}
              </View>
            </Section>
            <Section title={t.splitDetails}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
                {context.options.members.map((m) => (
                  <Chip
                    key={m.id}
                    testID={`expense-maintain-split-${m.id}`}
                    role="checkbox"
                    label={c.memberLabel(m.id, m.displayName)}
                    selected={fields.memberIds.includes(m.id)}
                    disabled={busy}
                    onPress={() =>
                      c.change({
                        memberIds: fields.memberIds.includes(m.id)
                          ? fields.memberIds.filter((id) => id !== m.id)
                          : [...fields.memberIds, m.id],
                      })
                    }
                  />
                ))}
              </View>
            </Section>
          </ExpenseMemberSelection>
          {fields.memberIds.some((id) => !context.options.members.some((m) => m.id === id)) && (
            <>
              <Notice tone="warning">{t.removedSplitMembers}</Notice>
              <Action
                testID="expense-maintain-remove-missing"
                disabled={busy}
                secondary
                label={t.removeMissingSplitMembers}
                onPress={() =>
                  c.change({
                    memberIds: fields.memberIds.filter((id) =>
                      context.options.members.some((m) => m.id === id)
                    ),
                  })
                }
              />
            </>
          )}
          {!context.options.members.some((m) => m.id === fields.payerId) && (
            <Notice tone="warning">{t.chooseCurrentPayer}</Notice>
          )}
          {mode === 'split' && (
            <SplitFields
              draft={editDraft(fields)}
              members={context.options.members.map((m) => ({
                id: m.id,
                label: c.memberLabel(m.id, m.displayName),
              }))}
              t={t}
              disabled={busy}
              attempted={!!error}
              requireSelection
              available={canSplitEdit(context, fields.splitMode)}
              accessoryId={amountAccessoryId}
              onChange={(patch) =>
                c.change({
                  splitMode: patch.splitMode ?? fields.splitMode,
                  splitValues: patch.splitValues ?? fields.splitValues,
                })
              }
            />
          )}
        </ExpenseFormSection>
      )}
    </>
  );
}

export function renderEditPreparedCard(c: EditExpenseController) {
  const { t, f, remove, mode, busy, online, latest, context, fields, prepared } = c;
  if (!prepared || !context || !fields) return null;
  return (
    <Card>
      <Title>{t.confirmExpenseEdit}</Title>
      <Copy>{remove ? t.deleteExpenseWarning : t.reviewExpenseChanges}</Copy>
      {!remove && (
        <>
          <DetailRow label={t.expenseDescription} value={fields.description} />
          <DetailRow label={t.date} value={f.date(fields.date)} />
          <DetailRow label={t.category} value={c.categoryName(fields.category)} />
          {fields.activityLink !== undefined && (
            <ExpenseActivity
              tripId={c.tripId}
              activityId={context.expense.activityId}
              selection={fields.activityLink}
            />
          )}
          {mode === 'basic' && (
            <>
              <DetailRow label={t.amountTwd} value={f.money(context.expense.amount)} />
              <DetailRow
                label={t.originalAmount}
                value={f.originalAmount(context.expense.originalAmount, context.expense.currency)}
              />
              <DetailRow label={t.exchangeRate} value={String(context.expense.exchangeRate)} />
              <DetailRow
                label={t.paidBy}
                value={c.memberLabel(context.expense.payerId, context.expense.payerName)}
              />
              <Section title={t.currentExpense}>
                {context.expense.splits.map((s, i) => (
                  <DetailRow
                    key={i}
                    label={c.memberLabel(s.userId, s.displayName)}
                    value={f.money(s.shareAmount)}
                  />
                ))}
              </Section>
            </>
          )}
          {mode !== 'basic' && (
            <>
              {mode === 'split' && fields.splitMode && (
                <DetailRow label={t.splitMode} value={splitLabel(fields.splitMode, t)} />
              )}
              <DetailRow
                label={t.originalAmount}
                value={`${f.originalAmount(context.expense.originalAmount, context.expense.currency)} → ${f.originalAmount(Number(fields.amountText), fields.currency)}`}
              />
              <DetailRow
                label={t.exchangeRate}
                value={`${String(context.expense.exchangeRate)} → ${fields.rateText}`}
              />
              <DetailRow
                label={t.amountTwd}
                value={`${f.money(context.expense.amount)} → ${f.money(prepared.preview!.amount)}`}
              />
              <DetailRow
                label={t.paidBy}
                value={c.memberLabel(
                  fields.payerId,
                  context.options.members.find((m) => m.id === fields.payerId)?.displayName ?? ''
                )}
              />
              <Section title={t.currentExpense}>
                {context.expense.splits.map((s, i) => (
                  <DetailRow
                    key={i}
                    label={c.memberLabel(s.userId, s.displayName)}
                    value={f.money(s.shareAmount)}
                  />
                ))}
              </Section>
            </>
          )}
        </>
      )}
      {prepared.preview && (
        <Section title={t.newExpenseShares}>
          {prepared.preview.splits.map((s) => (
            <View key={s.userId} style={{ gap: spacing.small }}>
              <DetailRow
                key={s.userId}
                label={c.memberLabel(s.userId, s.displayName)}
                value={f.money(s.shareAmount)}
              />
              {s.originalShareAmount !== undefined && (
                <DetailRow
                  label={t.originalAmount}
                  value={f.originalAmount(s.originalShareAmount, prepared.preview!.currency!)}
                />
              )}
            </View>
          ))}
        </Section>
      )}
      <Action
        testID="expense-maintain-confirm"
        variant={remove ? 'danger' : 'primary'}
        label={remove ? t.deleteExpense : t.confirmExpenseEdit}
        busy={busy}
        disabled={!online || Platform.OS === 'web' || !!latest}
        onPress={() => void c.submit()}
      />
    </Card>
  );
}
