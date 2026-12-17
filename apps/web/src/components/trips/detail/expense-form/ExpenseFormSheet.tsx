'use client';
import { travelExpenseItems, expenseCategories } from '@travel-budget/contracts';
import { CategoryIcon } from '@/components/TravelIcon';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';
import { useLedgerCurrency, TripLedgerProvider } from '@/components/trips/space/LedgerCurrency';

import { ArrowLeftRight, ChevronDown, ChevronUp, DollarSign, Loader2 } from 'lucide-react';
import { expenseDraftKey } from '@/lib/expenseDraftStorage';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatCurrency } from '@/constants/currencies';
import { getPinnedRate, getTripExpenseCurrencies } from '@/lib/tripCurrency';
import type { Expense, ItineraryDay, Member, TripCurrencySettings } from '@/types';

import { ConfirmDialog, ResponsiveFormSheet } from '@/components/common';
import { useToast } from '@/hooks/use-toast';
import { ReceiptUploader } from '@/components/trips/detail/ReceiptAttachments';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import { AmountField } from './AmountField';
import { CategoryPicker } from './CategoryPicker';
import { SplitSection } from './SplitSection';
import { AdvancedFields } from './AdvancedFields';
import { PayerDateFields } from './PayerDateFields';
import { useExpenseForm, type ExpenseFormData } from './useExpenseForm';

interface ExpenseFormSheetProps {
  baseCurrency?: string;
  mode: 'add' | 'edit';
  tripId: string;
  open: boolean;
  onClose: () => void;
  onSubmit: (data: ExpenseFormData) => Promise<void>;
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

const FORM_ID = 'expense-form';
const shortcuts = [
  ['breakfast', 'food'],
  ['lunch', 'food'],
  ['dinner', 'food'],
  ['coffee', 'food'],
  ['taxi', 'transportation'],
  ['ticket', 'tickets'],
] as const;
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
 * →「更多設定」折疊區（行程日／標籤／匯率／收據）。
 * 預設值＝我付款、今天、全員均分，理想流程三步完成。
 * 行動端為全螢幕 Sheet、桌機為 Dialog（ResponsiveFormSheet 雙形態）。
 */
export default function ExpenseFormSheet({
  baseCurrency: providedBase,
  mode,
  tripId,
  open,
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
  const { toast, toasts } = useToast();
  // A previous save notice can cover the next sheet's header or submit button.
  useEffect(() => {
    if (!open) return;
    for (const notice of toasts ?? []) {
      if (
        notice.open &&
        (notice.title === tOffline('queuedTitle') || notice.title === tExpense('form.draft.saved'))
      )
        notice.onOpenChange?.(false);
    }
  }, [open, toasts, tOffline, tExpense]);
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
  const sending = useRef(false);
  const focusAmount = () =>
    formRef.current?.querySelector<HTMLInputElement>('#expense-amount')?.focus();
  const [queued, setQueued] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // 內容留不住時才擋下離開：編輯既有支出（不落地草稿），或草稿寫入失敗。
  const [pendingLeave, setPendingLeave] = useState<PendingLeave | null>(null);

  const {
    form,
    setForm,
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
    totalAmountTWD,
    hasValidExchangeRate,
    anySelected,
    split,
    isValidSplit,
    splitWarning,
    preserveMoney,
    buildSubmitData,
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
    open,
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
    if (!isDirty()) {
      clearDraft();
      proceed();
      return;
    }
    if (draftEnabled) {
      if (persistDraft()) {
        toast({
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
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending.current) return;
    const again =
      draftEnabled && (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'another';
    setError('');

    if (activityLink && !source) return;
    const data = buildSubmitData();
    if (!data) return;
    if (!data.preserve_money && !isValidSplit) {
      setError(splitWarning);
      return;
    }

    sending.current = true;
    setSubmitting(true);
    try {
      await onSubmit(data);
      if (again) {
        setQueued(`${data.description} · ${data.currency} ${data.original_amount}`);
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
          toast({ title: tOffline('queuedTitle'), description: tOffline('queuedMessage') });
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
      setForm((prev) => ({ ...prev, exchange_rate: live.toString() }));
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
    form.currency !== baseCurrency && originalAmount > 0
      ? hasValidExchangeRate
        ? tExpense('form.summary.converted', {
            original: formatCurrency(originalAmount, form.currency, locale),
            converted: formatCurrency(totalAmountTWD, baseCurrency, locale),
          })
        : loadingRates
          ? tExpense('form.summary.loadingRate')
          : tExpense('error.exchangeRateRequired')
      : null;

  const submitDisabled =
    (activityLink && !source) ||
    submitting ||
    (!preserveMoney &&
      (!isValidSplit || !hasValidAmount || !hasValidExchangeRate || !form.original_amount));
  const tCategory = useTranslations('category');
  const extraItems = travelExpenseItems.map(([key, category]) => ({
    key,
    category,
    description: tExpense(`form.quick.${key}`),
  }));
  const quickItems = shortcuts.map(([key, category]) => ({
    key,
    category,
    description: tExpense(`form.quick.${key}`),
  }));
  const showQuickItems =
    draftEnabled &&
    !activityLink &&
    (!form.description.trim() ||
      [...quickItems, ...extraItems].some((item) => item.description === form.description));
  const pickItem = (description: string, category: string) => {
    setForm((prev) => ({ ...prev, description, category }));
    if (!form.original_amount) focusAmount();
  };
  const submitLabel = mode === 'add' ? tExpense('add') : tCommon('save');
  // 外幣缺匯率時強制展開「更多設定」，讓匯率欄位與錯誤訊息不被藏起來。
  const rateMissing = form.currency !== baseCurrency && !hasValidExchangeRate && !loadingRates;
  const advancedOpen = showAdvanced || rateMissing;
  const formTitle = mode === 'add' ? tExpense('add') : tExpense('edit');

  return (
    <>
      <TripLedgerProvider value={baseCurrency}>
        <ResponsiveFormSheet
          open={open}
          onOpenChange={(val) => !val && handleRequestClose()}
          title={
            tripName ? (
              <span className="flex min-w-0 flex-col">
                <span>{formTitle}</span>
                <span className="text-sm font-normal text-muted-foreground [overflow-wrap:anywhere]">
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
                className="h-auto min-h-12 min-w-0 whitespace-normal max-md:min-h-[48px] max-md:flex-[1_1_8rem] max-md:px-2 max-md:py-2 max-md:text-base"
              >
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {submitLabel}
              </Button>
              {draftEnabled && (
                <Button
                  type="submit"
                  form={FORM_ID}
                  value="another"
                  variant="outline"
                  className="-order-1 h-auto min-h-12 min-w-0 whitespace-normal max-md:min-h-[48px] max-md:flex-[1_1_8rem] max-md:px-2 max-md:py-2"
                  disabled={submitDisabled}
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
                {tOffline('queuedTitle')} · {queued}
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
            {mode !== 'edit' && activityLink && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg bg-muted px-3 text-sm">
                <span role="status" className="min-w-0 py-2 [overflow-wrap:anywhere]">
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
                    {tExpense('form.switchTripDraftHint', { trip: tripName })}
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
            <p className="text-xs text-muted-foreground">
              {tLedger('precision', { currency: baseCurrency })}
            </p>
            <AmountField
              amount={form.original_amount}
              currency={form.currency}
              onAmountChange={(value) => setForm({ ...form, original_amount: value })}
              onCurrencyChange={handleCurrencyChange}
              currencyOptions={getTripExpenseCurrencies(
                currencySettings,
                form.currency,
                baseCurrency
              )}
            />
            {conversionSummary && (
              <p
                className={
                  hasValidExchangeRate
                    ? '-mt-2 px-1 text-xs text-muted-foreground'
                    : '-mt-2 px-1 text-xs font-medium text-destructive-text'
                }
              >
                {conversionSummary}
              </p>
            )}

            {/* 2. 描述 */}
            <Input
              id="expense-description"
              aria-label={tExpense('form.description')}
              placeholder={tExpense('form.descriptionPlaceholder')}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              required
            />

            {showQuickItems && (
              <div
                role="group"
                aria-label={tExpense('form.quick.quickItems')}
                className={
                  locale === 'en'
                    ? 'grid grid-cols-3 gap-1.5 sm:grid-cols-6'
                    : 'grid grid-cols-3 gap-1.5 min-[375px]:grid-cols-6'
                }
              >
                {quickItems.map(({ key, description, category }) => (
                  <Button
                    key={key}
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={form.description === description && form.category === category}
                    className="h-auto whitespace-normal rounded-full px-1 text-sm [overflow-wrap:anywhere] aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                    onClick={() => pickItem(description, category)}
                  >
                    {description}
                  </Button>
                ))}
                <details className="col-span-full">
                  <summary className="min-h-11 cursor-pointer py-3 text-center text-sm font-medium text-primary">
                    {tExpense('form.quick.more')}
                  </summary>
                  <div className="grid gap-3 border-y py-3">
                    {expenseCategories.map((code) => (
                      <div key={code} className="flex flex-wrap items-center gap-2">
                        <span className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
                          <CategoryIcon code={code} size={18} />
                          {tCategory(code)}
                        </span>
                        {extraItems
                          .filter((item) => item.category === code)
                          .map(({ key, description, category }) => (
                            <Button
                              key={key}
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-pressed={
                                form.description === description && form.category === category
                              }
                              className="h-auto min-h-11 max-w-full whitespace-normal rounded-full px-3 text-sm [overflow-wrap:anywhere] aria-pressed:border-primary aria-pressed:bg-primary/10"
                              onClick={(event) => {
                                const panel = event.currentTarget.closest('details');
                                if (panel) {
                                  panel.open = false;
                                  panel.querySelector('summary')?.focus();
                                }
                                pickItem(description, category);
                              }}
                            >
                              {description}
                            </Button>
                          ))}
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            )}

            {/* 3. 分類（icon 網格） */}
            <CategoryPicker
              value={form.category}
              onChange={(category) => setForm((prev) => ({ ...prev, category }))}
            />

            {/* 4. 直接可改：付款人／日期／分帳（預設：我付款、今天、全員均分） */}
            <PayerDateFields
              payerId={form.payer_id}
              date={form.date}
              onPayerChange={(payer_id) => setForm((prev) => ({ ...prev, payer_id }))}
              onDateChange={(date) => setForm((prev) => ({ ...prev, date }))}
              members={members}
              currentUserId={currentUser?.id}
            />

            <div className="space-y-3">
              <Button
                type="button"
                variant="ghost"
                className="h-auto min-h-11 w-full justify-between whitespace-normal [overflow-wrap:anywhere] rounded-lg border px-3 py-2 text-left font-normal hover:bg-muted/60"
                onClick={() => setShowSplit(!showSplit)}
                aria-expanded={showSplit}
              >
                <span className="flex min-w-0 flex-col items-start">
                  <span className="text-xs text-muted-foreground">
                    {tExpense('form.splitWith')}
                  </span>
                  <span className="font-medium">{splitSummary}</span>
                </span>
                {showSplit ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>

              {showSplit && (
                <div className="rounded-lg bg-muted/30 p-3 animate-in fade-in slide-in-from-top-2">
                  <SplitSection
                    members={members}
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
            </div>

            {/* 5. 更多設定（折疊）：行程日／標籤／匯率／收據 */}
            <Button
              type="button"
              variant="ghost"
              className="h-auto min-h-11 w-full justify-between whitespace-normal [overflow-wrap:anywhere] rounded-lg border bg-muted/30 px-3 py-2 text-left font-normal text-muted-foreground hover:bg-muted/60"
              onClick={() => setShowAdvanced(!advancedOpen)}
              aria-expanded={advancedOpen}
              disabled={rateMissing}
            >
              <span className="flex min-w-0 flex-col items-start">
                <span className="font-medium text-foreground">{tExpense('form.moreSettings')}</span>
                <span className="text-xs">{tExpense('form.moreSettingsHint')}</span>
              </span>
              {advancedOpen ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </Button>

            {advancedOpen && (
              <div className="space-y-4 rounded-lg bg-muted/30 p-4 animate-in fade-in slide-in-from-top-2">
                <AdvancedFields
                  currency={form.currency}
                  exchangeRate={form.exchange_rate}
                  onExchangeRateChange={(exchange_rate) =>
                    setForm((prev) => ({ ...prev, exchange_rate }))
                  }
                  itineraryDays={itineraryDays}
                  itineraryDayIds={itineraryDayIds}
                  onItineraryDayToggle={handleItineraryDayToggle}
                  tags={tags}
                  onTagsChange={setTags}
                  existingTags={existingTags}
                  loadingRates={loadingRates}
                  ratesError={ratesError}
                  rateDate={rateDates[form.currency]}
                  onRefreshRates={handleRefreshRates}
                />

                <div className="space-y-2">
                  <Label>{tExpense('receipts.label')}</Label>
                  <ReceiptUploader tripId={tripId} value={attachments} onChange={setAttachments} />
                </div>
              </div>
            )}

            {/* 分帳警告固定顯示在折疊區之外——收合狀態下送出鍵被停用時，原因仍看得到 */}
            {splitWarning && (
              <Alert variant="warning">
                <DollarSign className="h-4 w-4" />
                <AlertTitle>{tCommon('warningTitle')}</AlertTitle>
                <AlertDescription>{splitWarning}</AlertDescription>
              </Alert>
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
