'use client';
import { budgetAfterEntry } from '@travel-budget/companion';
import { MAX_EXPENSE_AMOUNT } from '@travel-budget/contracts';
import { ExpenseShortcuts } from './ExpenseShortcuts';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import type { ExpenseOutcome, ExpenseSubmission } from '@/hooks/queries/useExpenseMutations';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';
import { useLedgerCurrency, TripLedgerProvider } from '@/components/trips/space/LedgerCurrency';

import { ArrowLeftRight, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { expenseDraftKey } from '@/lib/expenseDraftStorage';
import { useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { memberChoices } from '@/lib/memberNames';
import { cn } from '@/lib/utils';
import { useLocale, useTranslations } from 'next-intl';
import { formatCurrency } from '@/constants/currencies';
import { getPinnedRate, getTripExpenseCurrencies } from '@/lib/tripCurrency';
import type { Expense, ItineraryDay, Member, TripCurrencySettings } from '@/types';

import { ConfirmDialog, ResponsiveFormSheet } from '@/components/common';
import { QueryFeedback } from '@/components/common/QueryFeedback';
import type { ReadState } from '@/lib/queryReadState';
import { useToast } from '@/hooks/use-toast';
import { ReceiptUploader } from '@/components/trips/detail/ReceiptAttachments';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import { AmountField } from './AmountField';
import { CategoryPicker } from './CategoryPicker';
import { SplitSection } from './SplitSection';
import { AdvancedFields, ExchangeRateField } from './AdvancedFields';
import { PayerDateFields } from './PayerDateFields';
import { useExpenseForm, type ExpenseFormData } from './useExpenseForm';

interface ExpenseFormSheetProps {
  baseCurrency?: string;
  personalBudget?: { total: number | null; spent: number };
  mode: 'add' | 'edit';
  tripId: string;
  defaultsTripId?: string;
  open: boolean;
  /** Only the three unscoped fields are editable until the roster is ready. */
  preparation?: ReadState;
  /** Days and tag suggestions are independent of payer and split defaults. */
  optionsPreparation?: ReadState & { needsDays: boolean };
  onClose: () => void;
  onSubmit: (data: ExpenseFormData) => Promise<void | ExpenseSubmission>;
  members: Member[];
  currentUser: { id: string } | null;
  expense?: Expense | null; // Required for edit mode
  /** 本 trip 的行程日（供「關聯行程日」勾選）；無則不顯示該欄位。 */
  itineraryDays?: ItineraryDay[];
  /** 本 trip 內其他支出已用過的標籤（供標籤輸入的自動完成建議）。 */
  existingTags?: string[];
  /** 新增模式的預填描述（如清單購物項的品名）；編輯模式忽略。 */
  recoveryActivity?: import('@travel-budget/contracts').ActivityLink;
  initialActivity?: import('@travel-budget/contracts').ActivityExpenseDefaults;
  initialDescription?: string;
  /** 旅程幣別設定（預設幣別／常用排序／自訂匯率）；null/未傳 = 未設定。 */
  currencySettings?: TripCurrencySettings | null;
  /** 正在記帳的旅行名稱；顯示在標題下方，降低記錯帳本的機會。 */
  tripName?: string;
  /** 提供時在表單頂端顯示「切換旅行」（全域快速記帳有多趟可選時）。 */
  onSwitchTrip?: () => void;
  onViewActivity?: (activityId: string) => void;
}

function FormReadStatus({
  query,
  label,
  onRetry,
}: {
  query: ReadState;
  label: string;
  onRetry?: () => void;
}) {
  if (query.isPaused || (!query.isFetching && (query.isError || query.data !== undefined))) {
    return (
      <QueryFeedback
        hasData={false}
        isError={!query.isPaused}
        isFetching={!!query.isFetching}
        isPaused={query.isPaused}
        onRetry={() => {
          onRetry?.();
          void query.refetch();
        }}
      />
    );
  }
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {label}
    </p>
  );
}

const FORM_ID = 'expense-form';
function subscribeStorage(onChange: () => void) {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
}

/** 被擋下的離開動作：為什麼要問，以及使用者確認後要執行什麼。 */
interface PendingLeave {
  reason: 'edit' | 'storage';
  proceed: () => void;
}

/**
 * 新增／編輯支出表單（UI/UX 重設計 5.3 —— 最高頻操作）。
 * 欄位按輸入頻率排序（docs/archive/history/UX_IMPROVEMENTS.md）：
 * 旅行名稱（可切換）→ 金額（大字、自動聚焦）＋幣別 → 描述 → 分類
 * → 直接可改的付款人／日期／分帳摘要（點開即改分帳）
 * →「更多設定」折疊區（行程日／標籤／收據）。
 * 預設值＝我付款、今天、全員均分，理想流程三步完成。
 * 行動端為全螢幕 Sheet、桌機為 Dialog（ResponsiveFormSheet 雙形態）。
 */
export default function ExpenseFormSheet({
  baseCurrency: providedBase,
  personalBudget,
  mode,
  tripId,
  defaultsTripId,
  open,
  preparation,
  optionsPreparation,
  onClose,
  onSubmit,
  members,
  currentUser,
  expense,
  itineraryDays = [],
  existingTags = [],
  recoveryActivity,
  initialActivity,
  initialDescription,
  currencySettings = null,
  tripName,
  onSwitchTrip,
  onViewActivity,
}: ExpenseFormSheetProps) {
  const contextBase = useLedgerCurrency();
  const baseCurrency = providedBase ?? contextBase;
  const tExpense = useTranslations('expense');
  const tCommon = useTranslations('common');
  const tOffline = useTranslations('offline');
  const tLedger = useTranslations('ledger');
  const locale = useLocale();
  const { toast } = useToast();
  const hasLegacyDraft = useSyncExternalStore(
    subscribeStorage,
    () => {
      try {
        return mode === 'add' && open && !!localStorage.getItem(expenseDraftKey(tripId));
      } catch {
        return false;
      }
    },
    () => false
  );
  const formRef = useRef<HTMLFormElement>(null);
  const splitSection = useRef<HTMLDivElement>(null);
  const splitId = useId();
  const sending = useRef(false);
  const focusAmount = () =>
    formRef.current?.querySelector<HTMLInputElement>('#expense-amount')?.focus();
  const [queued, setQueued] = useState<{ title: string; detail: string }>();
  const [submitting, setSubmitting] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  // 內容留不住時才擋下離開：編輯既有支出（不落地草稿），或草稿寫入失敗。
  const [pendingLeave, setPendingLeave] = useState<PendingLeave | null>(null);

  const {
    form,
    setForm,
    changeEntry,
    hasEarlyEdits,
    error,
    setError,
    splitMode,
    splitState,
    showSplit,
    setShowSplit,
    showAdvanced,
    setShowAdvanced,
    attachments,
    setAttachments,
    itineraryDayIds,
    activityLink,
    setActivityLink,
    detachActivity,
    tags,
    setTags,
    exchangeRates,
    rateDates,
    loadingRates,
    ratesError,
    fetchExchangeRates,
    originalAmount,
    hasValidAmount,
    exceedsAmountLimit,
    totalAmountTWD,
    hasValidExchangeRate,
    anySelected,
    split,
    isValidSplit,
    splitFeedback,
    preserveMoney,
    buildSubmitData,
    suggestedDescription,
    saveDefaults,
    handleModeChange,
    handleSplitToggle,
    handleValueChange,
    handleSelectAll,
    handleItineraryDayToggle,
    isDirty,
    draftEnabled,
    draftRestored,
    persistDraft,
    clearDraft,
    discardDraft,
    startAnother,
    resumeDraft,
  } = useExpenseForm({
    baseCurrency,
    mode,
    tripId,
    defaultsTripId,
    open,
    preparing: !!preparation,
    members,
    currentUser,
    expense,
    itineraryDays,
    recoveryActivity,
    initialActivity,
    initialDescription,
    currencySettings,
  });

  /**
   * 表單要被收掉前的共同出口：×、點遮罩、Esc、手機下滑、footer 的「取消」，
   * 以及會把表單換掉的「切換旅行」（docs/archive/history/UX_IMPROVEMENTS.md）。
   * - 新增模式：有填過就靜靜存成草稿並提示，下次打開接著填。
   * - 編輯模式：草稿不落地，改過就先問「繼續編輯／捨棄修改」。
   * - 草稿寫不進 localStorage（配額用盡等）：不謊報已保留，改成先問過再離開。
   */
  const leaveForm = (proceed: () => void) => {
    if (sending.current) return;
    if (preparation) {
      if (hasEarlyEdits() || isDirty()) setPendingLeave({ reason: 'edit', proceed });
      else proceed();
      return;
    }
    if (!isDirty()) {
      clearDraft();
      proceed();
      return;
    }
    if (draftEnabled) {
      if (persistDraft()) {
        toast({
          type: 'background',
          title: tExpense('form.draft.saved'),
          description: tExpense('form.draft.savedHint'),
        });
        proceed();
        return;
      }
      setPendingLeave({ reason: 'storage', proceed });
      return;
    }
    setPendingLeave({ reason: 'edit', proceed });
  };

  const handleRequestClose = () => leaveForm(onClose);
  // 切換旅行會立刻換掉整張表單，debounce 的自動存檔來不及跑，這裡先把草稿定下來。
  const handleSwitchTrip = onSwitchTrip ? () => leaveForm(onSwitchTrip) : undefined;
  // 只有會留草稿的新增模式才提示；編輯模式切換前會先問是否捨棄修改。
  const showSwitchDraftHint = !!onSwitchTrip && !!tripName && draftEnabled && isDirty();

  const handleDiscardDraft = () => {
    discardDraft();
    focusAmount();
    toast({ title: tExpense('form.draft.discarded') });
  };

  const tActivity = useTranslations('itinerary.activities');
  const sourceDay =
    activityLink &&
    itineraryDays.find((day) =>
      mode === 'edit' && expense?.activity_id === activityLink.activityId
        ? day.activities.some((a) => a.id === activityLink.activityId)
        : day.id === activityLink.dayId
    );
  const source = sourceDay?.activities.find((activity) => activity.id === activityLink?.activityId);
  const resolvingLink =
    optionsPreparation?.needsDays && (!!activityLink || itineraryDayIds.length > 0);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (preparation || resolvingLink || sending.current || uploadingReceipt) return;
    const again =
      draftEnabled && (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'another';
    setError('');

    if (activityLink && !source) return;
    const data = buildSubmitData();
    if (!data) return;

    sending.current = true;
    setSubmitting(true);
    try {
      const submission = await onSubmit(data);
      if (draftEnabled) saveDefaults(data);
      const offline = submission?.wasOffline ?? !online;
      const title = tOffline(offline ? 'queuedTitle' : 'savingExpense');
      const resultTitle = (outcome: ExpenseOutcome) =>
        tOffline(
          {
            saved: 'savedExpense',
            refreshFailed: 'expenseRefreshFailed',
            rejected: 'expenseNeedsReview',
          }[outcome]
        );
      if (again) {
        const item = {
          title,
          detail: `${data.description} · ${data.currency} ${data.original_amount}`,
        };
        setQueued(item);
        void submission?.settled.then((outcome) =>
          setQueued((current) =>
            current === item ? { ...item, title: resultTitle(outcome) } : current
          )
        );
        startAnother();
        requestAnimationFrame(() => {
          focusAmount();
          formRef.current?.scrollIntoView?.({ block: 'start' });
        });
      } else {
        clearDraft();
        // Edit and outbox recovery own their own close semantics.
        if (draftEnabled) {
          onClose();
          // The pending row already shows online progress. Acknowledge an
          // offline save once, otherwise wait for the totals to catch up.
          if (offline) {
            toast({
              type: 'background',
              title,
              duration: 2600,
              description: tOffline('queuedMessage'),
            });
          } else {
            void submission?.settled.then((outcome) => {
              const saved = outcome === 'saved';
              toast({
                title: resultTitle(outcome),
                type: saved ? 'background' : 'foreground',
                variant: saved ? 'success' : 'destructive',
                duration: saved ? 1800 : 6500,
              });
            });
          }
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : tCommon('error.unknown'));
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  // 匯率帶入順序：基準幣固定 1 → 旅程自訂匯率 → 即時匯率。
  // 找不到新幣別的匯率時清空，不沿用前一個幣別的數字，以免靜默記錯。
  const handleCurrencyChange = (value: string) => {
    const pinned = getPinnedRate(currencySettings, value, baseCurrency);
    const rate =
      value === baseCurrency
        ? '1.0'
        : pinned != null
          ? String(pinned)
          : exchangeRates[value]?.toString() || '';
    setForm({ ...form, currency: value, exchange_rate: rate });
  };

  const handleRefreshRates = async () => {
    const rates = await fetchExchangeRates();
    const live = rates?.[form.currency];
    if (live) {
      // A refresh may finish after a switch to another currency or a manual edit.
      setForm((prev) =>
        prev.currency === form.currency && prev.exchange_rate === form.exchange_rate
          ? { ...prev, exchange_rate: live.toString() }
          : prev
      );
    }
  };

  // 分帳收合時仍顯示結果摘要，讓快速流程不以隱藏分帳方式為代價。
  const selectedMemberIds = members
    .filter((member) => splitState[member.id]?.selected)
    .map((member) => member.id);
  const selectedCount = selectedMemberIds.length;
  const firstSelectedShare = selectedMemberIds[0] ? (split.twd[selectedMemberIds[0]] ?? 0) : 0;
  // 均分有尾差（100／3 → 33.34、33.33、33.33）時不能宣稱「每人 X」，只說幾人均分。
  const evenShares = selectedMemberIds.every((id) => (split.twd[id] ?? 0) === firstSelectedShare);
  const firstShareLabel = hasValidExchangeRate
    ? formatCurrency(firstSelectedShare, baseCurrency, locale)
    : '—';
  const allocatedLabel = hasValidExchangeRate
    ? formatCurrency(split.allocatedTWD, baseCurrency, locale)
    : '—';
  const splitSummary =
    splitMode === 'equal'
      ? hasValidExchangeRate && !evenShares
        ? tExpense('form.summary.equalSplitUneven', { count: selectedCount })
        : tExpense('form.summary.equalSplit', {
            count: selectedCount,
            amount: firstShareLabel,
          })
      : tExpense('form.summary.customSplit', {
          mode: tExpense(`split.${splitMode}`),
          count: selectedCount,
          allocated: allocatedLabel,
        });
  const conversionSummary =
    form.currency !== baseCurrency && originalAmount > 0 && !exceedsAmountLimit
      ? hasValidExchangeRate
        ? tExpense('form.summary.converted', {
            original: formatCurrency(originalAmount, form.currency, locale),
            converted: formatCurrency(totalAmountTWD, baseCurrency, locale),
          })
        : loadingRates
          ? tExpense('form.summary.loadingRate')
          : tExpense('error.exchangeRateRequired')
      : null;

  // Each unavailable action references the existing field explanation. Avoid
  // repeating split, rate and activity errors in the sticky footer.
  function getBlockedReason() {
    if (preparation) return 'expense-preparation';
    if (resolvingLink) return 'expense-link-preparation';
    if (activityLink && !source) {
      return mode === 'edit' ? 'expense-activity-hint' : 'expense-activity-status';
    }
    if (preserveMoney) return;
    if (!hasValidAmount || exceedsAmountLimit) return 'expense-calculation';
    if (!hasValidExchangeRate) return 'expense-conversion';
    if (!isValidSplit) return 'expense-split-warning';
  }
  const blockedReason = getBlockedReason();
  const submitDisabled = submitting || uploadingReceipt || !!blockedReason;
  const online = useOnlineStatus();
  const tEntry = useTranslations('journeyEntry');
  const share = currentUser ? split.twd[currentUser.id] : undefined;
  const remaining =
    draftEnabled &&
    online &&
    !submitDisabled &&
    personalBudget &&
    share !== undefined &&
    totalAmountTWD > 0
      ? budgetAfterEntry(personalBudget.total, personalBudget.spent, share)
      : null;
  const pickItem = (description: string, category: string) => {
    setForm((prev) => ({ ...prev, description, category }));
    if (!form.original_amount) focusAmount();
  };
  const submitLabel = mode === 'add' ? tExpense('add') : tCommon('save');
  const choices = useMemo(() => memberChoices(members), [members]);
  const payer = choices.find((member) => member.id === form.payer_id);
  const payerDateFields = (
    <PayerDateFields
      payerId={form.payer_id}
      date={form.date}
      onPayerChange={(payer_id) => setForm((prev) => ({ ...prev, payer_id }))}
      onDateChange={(date) => setForm((prev) => ({ ...prev, date }))}
      members={choices}
      currentUserId={currentUser?.id}
    />
  );
  const formTitle = mode === 'add' ? tExpense('add') : tExpense('edit');

  return (
    <>
      <TripLedgerProvider value={baseCurrency}>
        <ResponsiveFormSheet
          open={open}
          onOpenAutoFocus={(event) => {
            if (mode === 'add' && formRef.current) {
              event.preventDefault();
              focusAmount();
            }
          }}
          onOpenChange={(val) => !val && handleRequestClose()}
          title={
            tripName ? (
              <span className="flex min-w-0 flex-col">
                <span>{formTitle}</span>
                <span
                  title={tripName}
                  className="max-w-full truncate text-sm font-normal text-muted-foreground"
                >
                  {tExpense('form.recordingTo', { trip: tripName })}
                </span>
              </span>
            ) : (
              formTitle
            )
          }
          description={tExpense('form.formDescription')}
          footer={
            <div className="flex w-full flex-wrap items-stretch justify-end gap-2 [overflow-wrap:anywhere] md:items-center">
              <Button
                type="button"
                variant="outline"
                onClick={handleRequestClose}
                disabled={submitting}
                className="-order-2 max-md:hidden"
              >
                {tCommon('cancel')}
              </Button>
              <Button
                type="submit"
                form={FORM_ID}
                disabled={submitDisabled}
                aria-describedby={blockedReason}
                aria-busy={submitting || uploadingReceipt}
                className="h-auto min-h-12 min-w-0 whitespace-normal max-md:min-h-[48px] max-md:flex-[1_1_8rem] max-md:px-2 max-md:py-2 max-md:text-base"
              >
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {uploadingReceipt ? tExpense('receipts.uploadingReceipt') : submitLabel}
              </Button>
              {draftEnabled && (
                <Button
                  type="submit"
                  form={FORM_ID}
                  value="another"
                  variant="outline"
                  className="-order-1 h-auto min-h-12 min-w-0 whitespace-normal max-md:min-h-[48px] max-md:flex-[1_1_8rem] max-md:px-2 max-md:py-2"
                  disabled={submitDisabled}
                  aria-describedby={blockedReason}
                  aria-busy={submitting || uploadingReceipt}
                >
                  {tExpense('form.quick.saveAnother')}
                </Button>
              )}
            </div>
          }
        >
          <form
            ref={formRef}
            inert={submitting}
            id={FORM_ID}
            onSubmit={handleSubmit}
            className="space-y-3 [overflow-wrap:anywhere]"
          >
            {queued && (
              <p role="status" className="text-sm font-medium text-primary">
                {queued.title} · {queued.detail}
              </p>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
                <AlertDescription>{ledgerErrorMessage(error, tLedger)}</AlertDescription>
              </Alert>
            )}

            {/* 帶回上次未完成的內容時明講，並給一鍵回到空白表單的出口 */}
            {hasLegacyDraft && (
              <p role="status" className="text-sm text-muted-foreground">
                {tLedger('legacyDraft')}
              </p>
            )}
            {mode === 'edit' &&
              (activityLink || itineraryDays.some((day) => day.activities.length)) && (
                <div className="space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-x-2">
                    <Label htmlFor="expense-activity">{tActivity('linkLabel')}</Label>
                    {source && onViewActivity && source.id === expense?.activity_id && (
                      <Button
                        type="button"
                        variant="link"
                        className="min-h-11 px-0"
                        onClick={() => leaveForm(() => onViewActivity(source.id))}
                      >
                        {tActivity('viewActivity')}
                      </Button>
                    )}
                  </div>
                  <select
                    id="expense-activity"
                    className="min-h-11 w-full min-w-0 truncate rounded-md border bg-background px-2 text-base"
                    value={activityLink?.activityId ?? ''}
                    aria-describedby="expense-activity-hint"
                    onChange={(e) => {
                      const activityId = e.target.value;
                      const day = itineraryDays.find((d) =>
                        d.activities.some((a) => a.id === activityId)
                      );
                      setActivityLink(day ? { dayId: day.id, activityId } : undefined);
                    }}
                  >
                    <option value="">{tActivity('noActivity')}</option>
                    {activityLink && !source && (
                      <option disabled value={activityLink.activityId}>
                        {tActivity('linkUnavailable')}
                      </option>
                    )}
                    {itineraryDays.map((day) =>
                      day.activities.map((activity) => (
                        <option key={activity.id} value={activity.id}>
                          {tActivity('activityOption', {
                            day: day.day_number,
                            title: [activity.time, activity.title].filter(Boolean).join(' '),
                          })}
                        </option>
                      ))
                    )}
                  </select>
                  <p id="expense-activity-hint" className="text-xs text-muted-foreground">
                    {activityLink && !source ? tActivity('linkUnavailable') : tActivity('linkHint')}
                  </p>
                </div>
              )}
            {resolvingLink && (
              <div id="expense-link-preparation">
                <FormReadStatus query={optionsPreparation} label={tCommon('loading')} />
              </div>
            )}
            {mode !== 'edit' && activityLink && !resolvingLink && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg bg-muted px-3 text-sm">
                <span
                  id="expense-activity-status"
                  role="status"
                  className="min-w-0 py-2 [overflow-wrap:anywhere]"
                >
                  {source ? tActivity('linked', { title: source.title }) : tActivity('missing')}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-11 max-w-full whitespace-normal text-foreground"
                  onClick={() => detachActivity(!sourceDay)}
                >
                  {tActivity('detach')}
                </Button>
              </div>
            )}
            {draftRestored && (
              <Alert>
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  <span>{tExpense('form.draft.restored')}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      resumeDraft();
                      focusAmount();
                    }}
                  >
                    {tExpense('form.draft.keepEditing')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11"
                    onClick={handleDiscardDraft}
                  >
                    {tExpense('form.draft.discard')}
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {/* 旅行名稱已常駐在標題下方；這裡只補切換入口，不重複顯示名稱 */}
            {onSwitchTrip && (
              <div className="-mt-2 flex items-center justify-end gap-2">
                {/* 填了內容才說明：草稿留在原旅行，不會跟著帶到另一趟（UX 第三輪第 3 項） */}
                {showSwitchDraftHint && (
                  <p id="switch-trip-draft-hint" className="text-xs text-muted-foreground">
                    {tExpense('form.switchTripDraftHint')}
                  </p>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleSwitchTrip}
                  aria-describedby={showSwitchDraftHint ? 'switch-trip-draft-hint' : undefined}
                  className="min-h-11 shrink-0 gap-1.5 text-muted-foreground"
                >
                  <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  {tExpense('form.switchTrip')}
                </Button>
              </div>
            )}

            {/* 1. 金額（Hero）＋幣別 */}
            {(!preparation || currentUser) && (
              <p className="text-xs text-muted-foreground">
                {tLedger('precision', { currency: baseCurrency })}
              </p>
            )}
            <AmountField
              amount={form.original_amount}
              currency={preparation && !currentUser ? '' : form.currency}
              preparing={!!preparation}
              amountError={
                !preparation && !preserveMoney && exceedsAmountLimit
                  ? tExpense('error.ledgerLimit', {
                      max: formatCurrency(MAX_EXPENSE_AMOUNT, baseCurrency, locale),
                    })
                  : undefined
              }
              emptyHint={!preparation ? tExpense('error.amountRequired') : undefined}
              onAmountChange={(value) => changeEntry('original_amount', value)}
              onCurrencyChange={handleCurrencyChange}
              currencyOptions={getTripExpenseCurrencies(
                currencySettings,
                form.currency,
                baseCurrency
              )}
            />
            {!preparation && (
              <>
                <ExchangeRateField
                  currency={form.currency}
                  exchangeRate={form.exchange_rate}
                  onExchangeRateChange={(exchange_rate) =>
                    setForm((prev) => ({ ...prev, exchange_rate }))
                  }
                  loadingRates={loadingRates}
                  ratesError={ratesError}
                  rateDate={
                    Number(form.exchange_rate) === exchangeRates[form.currency]
                      ? rateDates[form.currency]
                      : undefined
                  }
                  onRefreshRates={handleRefreshRates}
                />
                {remaining !== null && share !== undefined && (
                  <p
                    role="status"
                    className={
                      remaining < 0
                        ? '-mt-2 px-1 text-sm font-medium text-destructive-text'
                        : '-mt-2 px-1 text-sm font-medium text-primary'
                    }
                  >
                    {tEntry(remaining < 0 ? 'over' : 'remaining', {
                      share: formatCurrency(share, baseCurrency, locale),
                      amount: formatCurrency(Math.abs(remaining), baseCurrency, locale),
                    })}
                  </p>
                )}
                {conversionSummary && (
                  <p
                    id="expense-conversion"
                    className={
                      hasValidExchangeRate
                        ? '-mt-2 px-1 text-xs text-muted-foreground'
                        : '-mt-2 px-1 text-xs font-medium text-destructive-text'
                    }
                  >
                    {conversionSummary}
                  </p>
                )}
              </>
            )}
            {/* 2. 分類 */}
            <CategoryPicker
              value={form.category}
              onChange={(category) => changeEntry('category', category)}
            />

            {/* 3. 描述 */}
            <div className="space-y-1">
              <Label htmlFor="expense-description" className="text-sm text-muted-foreground">
                {tExpense('form.description')}
              </Label>
              <Input
                id="expense-description"
                placeholder={
                  mode === 'add'
                    ? tExpense('form.optionalDescription', { category: suggestedDescription })
                    : tExpense('form.descriptionPlaceholder')
                }
                value={form.description}
                onChange={(e) => changeEntry('description', e.target.value)}
                required={mode === 'edit'}
              />
            </div>
            {preparation ? (
              <div id="expense-preparation" className="rounded-lg border px-3 py-3">
                <FormReadStatus
                  query={preparation}
                  label={tExpense('form.loadingSplit')}
                  onRetry={focusAmount}
                />
              </div>
            ) : (
              <>
                {draftEnabled && !activityLink && (
                  <ExpenseShortcuts
                    key={currentUser?.id}
                    userId={currentUser?.id}
                    form={form}
                    pickItem={pickItem}
                  />
                )}

                {mode === 'edit' && payerDateFields}
                <div ref={splitSection} className="scroll-mt-2 space-y-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto min-h-11 w-full justify-between whitespace-normal [overflow-wrap:anywhere] rounded-lg border px-3 py-2 text-left font-normal hover:bg-muted/60"
                    onClick={() => {
                      setShowSplit(!showSplit);
                      if (!showSplit)
                        requestAnimationFrame(() =>
                          splitSection.current?.scrollIntoView?.({
                            block: 'start',
                            inline: 'nearest',
                          })
                        );
                    }}
                    aria-controls={showSplit ? splitId : undefined}
                    aria-expanded={showSplit}
                  >
                    <span className="flex min-w-0 flex-col items-start">
                      {mode === 'add' && (
                        <span className="flex max-w-full flex-wrap items-center gap-x-1 text-sm">
                          <span className="min-w-0 truncate" title={payer?.name}>
                            {tExpense('form.payer')}{' '}
                            {payer?.name || tExpense('form.payerPlaceholder')}
                          </span>
                          <time dateTime={form.date || undefined}>
                            · {form.date || tExpense('form.date')}
                          </time>
                        </span>
                      )}
                      <span className="sr-only">{tExpense('form.splitWith')}</span>
                      <span className="font-medium">{splitSummary}</span>
                    </span>
                    {showSplit ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </Button>

                  {showSplit && (
                    <div
                      id={splitId}
                      className="space-y-4 rounded-lg bg-muted/30 p-2 motion-safe:animate-in motion-safe:fade-in"
                    >
                      {mode === 'add' && payerDateFields}
                      <SplitSection
                        members={choices}
                        splitMode={splitMode}
                        splitState={splitState}
                        split={split}
                        currency={form.currency}
                        anySelected={anySelected}
                        originalAmount={originalAmount}
                        totalAmountTWD={totalAmountTWD}
                        onModeChange={handleModeChange}
                        onToggle={handleSplitToggle}
                        onValueChange={handleValueChange}
                        onSelectAll={handleSelectAll}
                      />
                    </div>
                  )}
                  {!preserveMoney && splitFeedback && (
                    <p
                      id="expense-split-warning"
                      role={isValidSplit ? 'status' : 'alert'}
                      className={cn(
                        'text-sm font-medium [overflow-wrap:anywhere]',
                        isValidSplit ? 'text-muted-foreground' : 'text-destructive-text'
                      )}
                    >
                      {splitFeedback}
                    </p>
                  )}
                </div>

                {/* 5. 更多設定（折疊）：行程日／標籤／收據 */}
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-11 w-full justify-between whitespace-normal [overflow-wrap:anywhere] rounded-lg border bg-muted/30 px-3 py-2 text-left font-normal text-muted-foreground hover:bg-muted/60"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  aria-expanded={showAdvanced}
                  disabled={uploadingReceipt}
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="font-medium text-foreground">
                      {tExpense('form.moreSettings')}
                    </span>
                    <span className="text-xs">{tExpense('form.moreSettingsHint')}</span>
                  </span>
                  {showAdvanced ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </Button>

                {showAdvanced && (
                  <div className="space-y-4 rounded-lg bg-muted/30 p-4 animate-in fade-in slide-in-from-top-2">
                    {optionsPreparation && !resolvingLink && (
                      <FormReadStatus query={optionsPreparation} label={tCommon('loading')} />
                    )}
                    <AdvancedFields
                      itineraryDays={itineraryDays}
                      itineraryDayIds={itineraryDayIds}
                      onItineraryDayToggle={handleItineraryDayToggle}
                      tags={tags}
                      onTagsChange={setTags}
                      existingTags={existingTags}
                    />

                    <div className="space-y-2">
                      <Label>{tExpense('receipts.label')}</Label>
                      <ReceiptUploader
                        onUploadingChange={setUploadingReceipt}
                        tripId={tripId}
                        value={attachments}
                        onChange={setAttachments}
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </form>
        </ResponsiveFormSheet>
      </TripLedgerProvider>
      <ConfirmDialog
        open={pendingLeave != null}
        title={tExpense(
          pendingLeave?.reason === 'storage'
            ? 'form.draft.saveFailedTitle'
            : 'form.draft.unsavedTitle'
        )}
        message={tExpense(
          pendingLeave?.reason === 'storage'
            ? 'form.draft.saveFailedMessage'
            : 'form.draft.unsavedMessage'
        )}
        confirmText={tExpense(
          pendingLeave?.reason === 'storage'
            ? 'form.draft.discardContent'
            : 'form.draft.discardChanges'
        )}
        cancelText={tExpense('form.draft.keepEditing')}
        severity="warning"
        onConfirm={() => {
          const proceed = pendingLeave?.proceed;
          setPendingLeave(null);
          proceed?.();
        }}
        onCancel={() => setPendingLeave(null)}
      />
    </>
  );
}
