import { useState } from 'react';
import { travelExpenseItems } from '@travel-budget/contracts';
import { activityExpenseMessages } from '@/i18n/activityExpenseMessages';
import { formatIcuMessage } from '@/i18n/icu';
import { Keyboard, Text, View } from 'react-native';
import { ApiError } from '@/api/client';
import { baseCurrency } from '@/api/ledger';
import { Disclosure } from '@/components/Disclosure';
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
  usePalette,
} from '@/components/ui';
import { errorMessage } from '@/features/auth/errorMessage';
import { localDate } from '@/i18n/format';
import { isTwdQueueDraft } from '@/storage/expenseDrafts';
import { spacing } from '@/theme/tokens';
import { currencyDefaults, draftCurrencies } from './draft';
import { ExpenseFormSection, ExpenseMemberSelection } from './ExpenseFormParts';
import { CategoryPicker, CategoryLine } from './CategoryPicker';
import { categoryLabel } from './rows';
import { SplitFields } from './SplitFields';
import { splitLabel, splitModeOf, supportsSplitCreate } from './splitInput';
import {
  useNewExpenseEntryController,
  type EntryFormProps,
  type NewExpenseEntryController,
} from './useNewExpenseEntryController';

const shortcuts = [
  ['quickBreakfast', 'food'],
  ['quickLunch', 'food'],
  ['quickDinner', 'food'],
  ['quickCoffee', 'food'],
  ['quickTaxi', 'transportation'],
  ['quickTicket', 'tickets'],
] as const;

export function EntryForm(props: EntryFormProps) {
  const c = useNewExpenseEntryController(props);
  const messages = activityExpenseMessages[c.f.locale];
  const [expanded, setExpanded] = useState(false);
  const [quick, setQuick] = useState(!!c.draft.activity);
  const choices = shortcuts.filter(([, category]) => c.options.categories.includes(category));
  const [showMore, setShowMore] = useState(false);
  const extraItems = travelExpenseItems
    .filter(([, code]) => c.options.categories.includes(code))
    .map(([id, category]) => {
      const key =
        `quick${id.charAt(0).toUpperCase()}${id.slice(1)}` as `quick${Capitalize<typeof id>}`;
      return { key, category, description: c.t[key] };
    });
  function pickItem(description: string, category: typeof c.draft.category) {
    setQuick(true);
    setShowMore(false);
    c.chooseShortcut(description, category);
    if (c.draft.amountText) Keyboard.dismiss();
    else c.amountInput.current?.focus();
  }
  const showChoices =
    !c.draft.activity &&
    (choices.length > 0 || extraItems.length > 0) &&
    (!c.draft.description.trim() ||
      choices.some(([key]) => c.draft.description === c.t[key]) ||
      extraItems.some((item) => item.description === c.draft.description));
  const compact =
    quick &&
    !expanded &&
    splitModeOf(c.draft) === 'equal' &&
    !c.issues.some((issue) => issue.field !== 'amount');
  const payer = c.options.members.find((member) => member.id === c.draft.payerId);
  return (
    <>
      <Action
        variant="ghost"
        label={c.t.switchTrip}
        testID="new-expense-switch-trip"
        disabled={c.locked}
        onPress={c.openSwitchTripPrompt}
      />
      {c.switchFailed && <Notice tone="danger">{c.t.draftSaveFailed}</Notice>}
      {c.readStorageFailed && <Notice tone="danger">{c.t.storageError}</Notice>}
      {c.draft.activity && (
        <Card>
          <Copy>
            {formatIcuMessage(c.f.locale, messages.linked, { title: c.draft.activity.title })}
          </Copy>
          <Action
            variant="ghost"
            label={messages.detach}
            disabled={c.locked}
            onPress={() => c.edit({ activity: undefined })}
          />
        </Card>
      )}
      {renderMoneySection(c)}
      {iosKeyboardAccessory({
        nativeID: c.amountAccessoryId,
        testID: 'new-expense-keyboard-done',
        label: c.t.done,
        palette: c.p,
      })}
      {showChoices && (
        <View style={{ gap: spacing.small }}>
          <Copy>{c.t.quickItems}</Copy>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
            {choices.map(([key, category]) => (
              <Chip
                key={key}
                testID={`new-expense-${key}`}
                role="button"
                label={c.t[key]}
                disabled={c.locked}
                selected={c.draft.description === c.t[key] && c.draft.category === category}
                onPress={() => pickItem(c.t[key], category)}
              />
            ))}
          </View>
          {extraItems.length > 0 && (
            <Action
              variant="ghost"
              label={showMore ? c.t.quickLess : c.t.quickMore}
              testID="quick-expense-more"
              disabled={c.locked}
              onPress={() => setShowMore((old) => !old)}
            />
          )}
          {showMore &&
            c.options.categories.map((code) => {
              const group = extraItems.filter((item) => item.category === code);
              return (
                group.length > 0 && (
                  <View key={code} style={{ gap: spacing.small }}>
                    <CategoryLine code={code}>
                      <Copy>{categoryLabel(code, c.t)}</Copy>
                    </CategoryLine>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small }}>
                      {group.map(({ key, category, description }) => (
                        <Chip
                          key={key}
                          testID={'new-expense-' + key}
                          role="button"
                          label={description}
                          disabled={c.locked}
                          selected={
                            c.draft.description === description && c.draft.category === category
                          }
                          onPress={() => pickItem(description, category)}
                        />
                      ))}
                    </View>
                  </View>
                )
              );
            })}
        </View>
      )}
      {compact ? (
        <Card testID="quick-expense-summary">
          {!c.current && (
            <>
              <Copy>
                {c.draft.description} · {categoryLabel(c.draft.category, c.t)} ·{' '}
                {c.f.date(c.draft.date)}
              </Copy>
              <Copy>
                {c.t.paidBy} · {c.memberLabel(c.draft.payerId, payer?.displayName ?? '')} ·{' '}
                {c.t.splitMembers} {c.draft.memberIds.length} · {splitLabel('equal', c.t)}
              </Copy>
            </>
          )}
          <Action
            variant="ghost"
            testID="quick-expense-adjust"
            label={c.t.quickAdjust}
            disabled={c.locked}
            onPress={() => setExpanded(true)}
          />
        </Card>
      ) : (
        <>
          {renderDetailsSection(c)}
          {renderPaymentSplitSection(c)}
        </>
      )}
      {renderPreviewAndConfirmSection(c)}
      {renderOfflineAndFooterSection(c)}
    </>
  );
}

function renderMoneySection(c: NewExpenseEntryController) {
  const { t, options, draft, locked, rates, rateError, rateLoading, localOnly, online } = c;
  return (
    <View testID="new-expense-money" style={{ gap: spacing.compact }}>
      <TextField
        testID="new-expense-amount"
        inputRef={c.amountInput}
        autoFocus={!draft.amountText}
        label={
          (draft.currency ?? 'TWD') === baseCurrency(options)
            ? t.amountTwd
            : `${t.originalAmount} (${draft.currency})`
        }
        kind="amount"
        placeholder="0"
        accessibilityHint={t.amountHint}
        value={draft.amountText}
        onChangeText={(amountText) => {
          c.reset();
          c.edit({ amountText });
        }}
        editable={!locked}
        keyboardType="decimal-pad"
        returnKeyType="done"
        onSubmitEditing={Keyboard.dismiss}
        inputAccessoryViewID={c.amountAccessoryId}
        autoCorrect={false}
        error={c.message('amount')}
      />
      <Section title={t.expenseCurrency}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {draftCurrencies(options, draft).map((code) => (
            <Chip
              key={code}
              testID={`new-expense-currency-${code}`}
              label={code}
              selected={(draft.currency ?? 'TWD') === code}
              disabled={locked}
              onPress={() => {
                c.clearLoadedRates();
                c.edit({
                  ...currencyDefaults(options, code),
                  ledger: draft.ledger,
                  apiVersion: draft.apiVersion,
                });
              }}
            />
          ))}
        </View>
        {!!c.message('currency') && <FieldError message={c.message('currency')!} />}
      </Section>
      {(draft.currency ?? 'TWD') !== baseCurrency(options) && (
        <>
          <TextField
            testID="new-expense-rate"
            label={t.exchangeRate}
            value={draft.rateText ?? ''}
            keyboardType="decimal-pad"
            returnKeyType="done"
            onSubmitEditing={Keyboard.dismiss}
            inputAccessoryViewID={c.amountAccessoryId}
            editable={!locked}
            autoCorrect={false}
            error={c.message('rate')}
            onChangeText={(rateText) =>
              c.edit({ rateText, rateSource: 'manual', rateDate: undefined })
            }
          />
          <Copy>{t.expenseRateHint}</Copy>
          <Copy>
            {draft.rateSource === 'reference'
              ? `${t.referenceRate} · Frankfurter · ${draft.rateDate ?? ''}`
              : draft.rateSource === 'trip'
                ? draft.rateText
                  ? t.customRate
                  : t.rateUnavailable
                : t.manualRate}
          </Copy>
          <Action
            testID="new-expense-load-rates"
            secondary
            label={t.loadReferenceRates}
            busy={rateLoading}
            disabled={localOnly || !online || locked}
            onPress={() => void c.loadRates()}
          />
          {rateError && <Notice tone="warning">{t.rateLoadFailed}</Notice>}
          {rates && (
            <Card>
              {rates.rates[draft.currency!] !== undefined ? (
                <>
                  <DetailRow label={t.referenceRate} value={String(rates.rates[draft.currency!])} />
                  <DetailRow label={t.ratePublished} value={rates.dates[draft.currency!]} />
                  <Copy>Frankfurter</Copy>
                  <Action
                    testID="new-expense-use-rate"
                    secondary
                    label={t.useReferenceRate}
                    disabled={locked}
                    onPress={() =>
                      c.edit({
                        rateText: String(rates.rates[draft.currency!]),
                        rateSource: 'reference',
                        rateDate: rates.dates[draft.currency!],
                      })
                    }
                  />
                </>
              ) : (
                <Notice tone="warning">{t.rateUnavailable}</Notice>
              )}
            </Card>
          )}
        </>
      )}
    </View>
  );
}

function renderDetailsSection(c: NewExpenseEntryController) {
  const { t, options, draft, locked } = c;
  return (
    <ExpenseFormSection title={t.expenseDetails} testID="new-expense-details">
      <TextField
        testID="new-expense-description"
        label={t.expenseDescription}
        multiline
        submitBehavior="submit"
        value={draft.description}
        onChangeText={(description) => c.edit({ description })}
        editable={!locked}
        returnKeyType="next"
        onSubmitEditing={() => c.dateInput.current?.focus()}
        error={c.message('description')}
      />
      <Section title={t.category}>
        <CategoryPicker
          codes={options.categories}
          selected={draft.category}
          disabled={locked}
          onChange={(category) => c.edit({ category })}
          testPrefix="new-expense-category-"
        />
        {!!c.message('category') && <FieldError message={c.message('category')!} />}
      </Section>
      <TextField
        testID="new-expense-date"
        inputRef={c.dateInput}
        label={t.date}
        placeholder={t.dateFormatHint}
        value={draft.date}
        onChangeText={(date) => c.edit({ date })}
        editable={!locked}
        keyboardType="numbers-and-punctuation"
        returnKeyType="done"
        onSubmitEditing={Keyboard.dismiss}
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={10}
        error={c.message('date')}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip
          testID="new-expense-date-prev"
          role="button"
          label={t.previousDay}
          disabled={locked}
          onPress={() => c.shiftDate(-1)}
        />
        <Chip
          testID="new-expense-date-today"
          role="button"
          label={t.today}
          disabled={locked}
          onPress={() => c.edit({ date: localDate() })}
        />
        <Chip
          testID="new-expense-date-next"
          role="button"
          label={t.nextDay}
          disabled={locked}
          onPress={() => c.shiftDate(1)}
        />
      </View>
    </ExpenseFormSection>
  );
}

function renderPaymentSplitSection(c: NewExpenseEntryController) {
  const { t, options, draft, locked, missingMembers, attempted } = c;
  return (
    <ExpenseFormSection title={t.expensePaymentSplit} testID="new-expense-payment">
      <ExpenseMemberSelection
        testID="new-expense-members-toggle"
        t={t}
        disabled={locked}
        needsAttention={missingMembers.length > 0 || !!c.message('payer') || !!c.message('members')}
        count={draft.memberIds.length}
        payer={c.memberLabel(
          draft.payerId,
          options.members.find((m) => m.id === draft.payerId)?.displayName ?? ''
        )}
      >
        <Section title={t.paidBy}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {options.members.map((member) => (
              <Chip
                key={member.id}
                testID={`new-expense-payer-${member.id}`}
                label={c.memberLabel(member.id, member.displayName)}
                selected={draft.payerId === member.id}
                disabled={locked}
                onPress={() => c.edit({ payerId: member.id })}
              />
            ))}
          </View>
        </Section>
        <Section title={t.splitMembers}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {options.members.map((member) => (
              <Chip
                key={member.id}
                testID={`new-expense-member-${member.id}`}
                role="checkbox"
                label={c.memberLabel(member.id, member.displayName)}
                selected={draft.memberIds.includes(member.id)}
                disabled={locked}
                onPress={() => c.toggleMember(member.id)}
              />
            ))}
          </View>
        </Section>
      </ExpenseMemberSelection>
      {!!c.message('payer') && <FieldError message={c.message('payer')!} />}
      {missingMembers.length > 0 && (
        <>
          <Notice tone="warning">{t.draftMembersChanged}</Notice>
          <Action
            secondary
            label={t.draftRemoveMembers}
            testID="draft-remove-members"
            disabled={locked}
            onPress={() =>
              c.edit({ memberIds: draft.memberIds.filter((id) => !missingMembers.includes(id)) })
            }
          />
        </>
      )}
      {!!c.message('members') && <FieldError message={c.message('members')!} />}
      <SplitFields
        draft={draft}
        members={options.members.map((m) => ({
          id: m.id,
          label: c.memberLabel(m.id, m.displayName),
        }))}
        t={t}
        disabled={locked}
        attempted={attempted}
        available={supportsSplitCreate(options, splitModeOf(draft))}
        accessoryId={c.amountAccessoryId}
        onChange={c.edit}
      />
      {!!c.message('split') && <FieldError message={c.message('split')!} />}
    </ExpenseFormSection>
  );
}

function renderPreviewAndConfirmSection(c: NewExpenseEntryController) {
  const {
    t,
    f,
    options,
    draft,
    localOnly,
    online,
    locked,
    submitting,
    saveStatus,
    issues,
    current,
    stale,
    previewing,
    previewError,
  } = c;
  const blocked =
    localOnly || !current || !online || locked || saveStatus !== 'saved' || issues.length > 0;
  return (
    <View testID="new-expense-review" style={{ gap: spacing.compact }}>
      <Action
        testID="new-expense-preview"
        variant={current ? 'secondary' : 'primary'}
        label={previewing ? t.previewing : t.previewSplit}
        busy={previewing}
        disabled={
          localOnly ||
          !online ||
          locked ||
          (splitModeOf(draft) !== 'equal' && !supportsSplitCreate(options, splitModeOf(draft)))
        }
        onPress={() => void c.runPreview()}
      />
      {!!previewError && (
        <Notice tone="danger">
          {previewError instanceof ApiError && previewError.code === 'VALIDATION_ERROR'
            ? t.splitPreviewInvalid
            : errorMessage(previewError, t)}
        </Notice>
      )}
      {stale && <Notice tone="warning">{t.previewStale}</Notice>}
      {current && (
        <Section title={t.previewTitle}>
          <Copy>{t.previewHint}</Copy>
          <Card testID="new-expense-preview-card">
            <DetailRow label={t.splitMode} value={splitLabel(splitModeOf(draft), t)} />
            <DetailRow
              testID="new-expense-preview-total"
              label={t.amountTwd}
              value={f.money(current.amount)}
            />
            {(draft.currency ?? 'TWD') !== baseCurrency(options) && (
              <>
                <DetailRow
                  label={t.originalAmount}
                  value={f.originalAmount(current.originalAmount!, current.currency!)}
                />
                <DetailRow label={t.exchangeRate} value={String(current.exchangeRate)} />
              </>
            )}
            <DetailRow label={t.expenseDescription} value={draft.description} />
            <DetailRow label={t.category} value={categoryLabel(draft.category, t)} />
            <DetailRow label={t.date} value={f.date(draft.date)} />
            <DetailRow
              label={t.paidBy}
              value={c.memberLabel(
                draft.payerId,
                options.members.find((m) => m.id === draft.payerId)?.displayName ?? ''
              )}
            />
            {current.splits.map((split, index) => (
              <View key={split.userId} style={{ gap: spacing.small }}>
                <DetailRow
                  testID={`new-expense-split-${index}`}
                  label={c.memberLabel(split.userId, split.displayName)}
                  value={f.money(split.shareAmount)}
                />
                {split.originalShareAmount !== undefined && (
                  <DetailRow
                    testID={`new-expense-original-split-${index}`}
                    label={t.originalAmount}
                    value={f.originalAmount(split.originalShareAmount, current.currency!)}
                  />
                )}
              </View>
            ))}
          </Card>
        </Section>
      )}
      {!current && !stale && <Copy>{t.previewNeeded}</Copy>}
      <Action
        testID="new-expense-confirm"
        label={submitting ? t.saving : t.confirmSave}
        busy={submitting}
        disabled={blocked}
        onPress={() => void c.confirm()}
      />
      {current && (
        <Action
          testID="new-expense-confirm-another"
          secondary
          label={t.quickSaveAnother}
          disabled={blocked}
          onPress={() => void c.confirm(true)}
        />
      )}
    </View>
  );
}

function renderOfflineAndFooterSection(c: NewExpenseEntryController) {
  const { t, draft, localOnly, online, locked, submitting, saveStatus, queueError } = c;
  return (
    <>
      <Section title={t.offlineExpenseConfirm}>
        <Notice>
          {isTwdQueueDraft(draft)
            ? t.queueRule
            : splitModeOf(draft) !== 'equal'
              ? t.advancedDraftOnlineOnly
              : t.foreignDraftOnlineOnly}
        </Notice>
        {!!queueError && <Notice tone="danger">{t.entryNotSent}</Notice>}
        <Action
          testID="expense-queue-confirm"
          variant={localOnly || !online ? 'primary' : 'secondary'}
          label={t.queueConfirm}
          busy={submitting}
          disabled={locked || saveStatus !== 'saved' || !isTwdQueueDraft(draft)}
          onPress={() => void c.enqueue()}
        />
      </Section>
      <Disclosure testID="expense-form-help" title={t.expenseFormHelp}>
        <Copy>{t.newExpenseHint}</Copy>
        <Copy>{t.draftHint}</Copy>
      </Disclosure>
      <Action
        variant="ghost"
        label={t.draftDiscard}
        testID="draft-discard"
        disabled={locked}
        onPress={() => {
          c.reset();
          void c.editor.discard();
        }}
      />
    </>
  );
}

function FieldError({ message }: { message: string }) {
  const p = usePalette();
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ color: p.danger, fontSize: 16, lineHeight: 25 }}
    >
      {message}
    </Text>
  );
}
