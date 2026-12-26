'use client';

import { entryAmount } from '@travel-budget/companion';
import type { ActivityExpenseDefaults, ActivityLink } from '@travel-budget/contracts';

import { MAX_EXPENSE_AMOUNT, referenceRatesSchema } from '@travel-budget/contracts';
import { rebaseReferenceRates } from '@/lib/referenceRateMath';
import { formatCurrency, getAllCurrencyCodes } from '@/constants/currencies';
import { ROUTES } from '@/constants/routes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { roundMoney } from '@/lib/money';
import { DEFAULT_CATEGORY, getCategory } from '@/constants/categories';
import { computeSplits, reconstructOriginalShares, type SplitMode } from '@/lib/expenseSplit';
import {
  clearExpenseDraft,
  loadExpenseDraft,
  saveExpenseDraft,
  serializeExpenseDraft,
  type ExpenseDraftSnapshot,
} from '@/lib/expenseDraftStorage';
import { expenseDefaults } from '@/lib/entryDefaults';
import { getPinnedRate } from '@/lib/tripCurrency';
import { toDateInputValue, toLocalDateInputValue } from '@/lib/dateInput';
import type {
  Expense,
  ExpenseAttachment,
  ItineraryDay,
  Member,
  TripCurrencySettings,
} from '@/types';

export interface ExpenseFormData {
  preserve_money?: boolean;
  base_currency?: string;
  contractVersion?: 2;
  expected_revision?: string;
  payer_id: string;
  original_amount: string;
  currency: string;
  exchange_rate: string;
  description: string;
  category: string;
  date: string;
  splits: { user_id: string; share_amount: number }[];
  attachments: ExpenseAttachment[];
  /** 關聯的行程日 id（可複選）；不關聯時為空陣列。 */
  itinerary_day_ids: string[];
  itinerary_activity?: ActivityLink | null;
  /** 自訂標籤（可複選，自由文字）；無標籤時為空陣列。 */
  tags: string[];
}

export type SplitState = Record<string, { selected: boolean; value: string }>;

interface UseExpenseFormArgs {
  baseCurrency?: string;
  mode: 'add' | 'edit';
  /** 草稿以旅行為單位各存一份；新增模式才會寫入。 */
  tripId: string;
  /** Canonical ID shared between the URL code and freshly created trips. */
  defaultsTripId?: string;
  open: boolean;
  preparing?: boolean;
  members: Member[];
  currentUser: { id: string } | null;
  expense?: Expense | null;
  /** 新增模式的預填描述（如清單購物項品名）；編輯模式忽略。 */
  itineraryDays?: ItineraryDay[];
  recoveryActivity?: ActivityLink;
  initialActivity?: ActivityExpenseDefaults;
  initialDescription?: string;
  /** 旅程幣別設定（預設幣別／自訂匯率）；null/未傳 = 未設定（預設基準幣、參考匯率）。 */
  currencySettings?: TripCurrencySettings | null;
}

/**
 * 把存下來的草稿對齊目前成員：離開期間成員可能被移除或新增。
 * 草稿裡完全沒有目前任何成員（例如換了旅行成員名單）時視為無法使用，回 null 走預設值。
 */
function alignDraft(
  draft: ExpenseDraftSnapshot | null,
  members: Member[],
  defaults: ExpenseDraftSnapshot
): ExpenseDraftSnapshot | null {
  if (!draft) return null;
  const known = members.filter((m) => draft.splitState[m.id]);
  if (known.length === 0) return null;

  const splitState: SplitState = {};
  members.forEach((m) => {
    splitState[m.id] = draft.splitState[m.id] ?? { selected: false, value: '' };
  });
  const payerExists = members.some((m) => m.id === draft.form.payer_id);

  return {
    ...draft,
    form: {
      ...draft.form,
      payer_id: payerExists ? draft.form.payer_id : defaults.form.payer_id,
    },
    splitState,
  };
}

/**
 * 支出表單的狀態與計算（自 701 行的 ExpenseFormDialog 抽出，UI/UX 重設計 Phase 4）。
 * 分帳計算委派給純函式 lib/expenseSplit（有單元測試）：輸入為原幣，
 * 儲存時換算成帳本基準幣寫入 Expense.splits[].shareAmount。
 */
export function useExpenseForm({
  baseCurrency = 'TWD',
  mode,
  tripId,
  defaultsTripId = tripId,
  open,
  preparing = false,
  members,
  currentUser,
  expense,
  itineraryDays,
  recoveryActivity,
  initialActivity,
  initialDescription,
  currencySettings,
}: UseExpenseFormArgs) {
  const tExpense = useTranslations('expense');
  const t = useTranslations();
  const tCommon = useTranslations('common');
  const locale = useLocale();

  const [error, setError] = useState('');
  const [form, setForm] = useState({
    payer_id: '' as string,
    original_amount: '',
    currency: baseCurrency,
    exchange_rate: '1.0',
    description: '',
    category: DEFAULT_CATEGORY,
    date: toLocalDateInputValue(),
  });

  const [splitMode, setSplitMode] = useState<SplitMode>('equal');
  const [splitState, setSplitState] = useState<SplitState>({});
  // 付款人／日期直接露出；分帳明細與「更多設定」（行程日／標籤／匯率／收據）預設收合，
  // 讓「金額 → 描述 → 送出」三步完成，改分帳只需展開一層。
  const [showSplit, setShowSplit] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [attachments, setAttachments] = useState<ExpenseAttachment[]>([]);
  const [activityLink, setActivityLink] = useState<ActivityLink>();
  const [itineraryDayIds, setItineraryDayIds] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);

  // 只有「從零開始新增」才留草稿：編輯既有支出、或從離線草稿修補（expense 有值）都不寫入，
  // 免得本機內容和伺服器上的支出各說各話。
  const draftTripId =
    mode === 'add' && !expense
      ? `${typeof location === 'undefined' ? 'server' : location.origin}:${currentUser?.id ?? 'anonymous'}:${tripId}:${baseCurrency}:v2`
      : null;
  const continued = useRef(false);
  // Preserve only fields the user touched before the roster arrived. In
  // particular, an explicitly cleared description overrides a saved draft.
  type EarlyFields = Pick<typeof form, 'original_amount' | 'category' | 'description'>;
  const earlyEdits = useRef<Partial<EarlyFields>>({});
  const changeEntry = (field: keyof EarlyFields, value: string) => {
    if (preparing) earlyEdits.current[field] = value;
    setForm((prev) => ({ ...prev, [field]: value }));
  };
  const [draftRestored, setDraftRestored] = useState(false);
  // 開啟當下的「原始內容」，用來判斷使用者有沒有改過（新增＝預設值，編輯＝該筆支出）。
  const baselineRef = useRef<ExpenseDraftSnapshot | null>(null);
  const [moneyBaseline, setMoneyBaseline] = useState<ExpenseDraftSnapshot | null>(null);

  // Exchange rate states
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({});
  const [loadingRates, setLoadingRates] = useState(false);
  const [ratesError, setRatesError] = useState('');
  const [rateDates, setRateDates] = useState<Record<string, string>>({});

  const fetchExchangeRates = async (): Promise<Record<string, number> | null> => {
    setLoadingRates(true);
    setRatesError('');
    try {
      const response = await fetch(ROUTES.API.EXCHANGE_RATES);
      if (!response.ok) throw new Error('rates unavailable');
      const snapshot = referenceRatesSchema.parse(await response.json());
      const data = rebaseReferenceRates(snapshot, baseCurrency, getAllCurrencyCodes());
      setRateDates(data.dates);
      setExchangeRates(data.rates);
      return data.rates;
    } catch {
      setExchangeRates({});
      setRateDates({});
      setRatesError(tExpense('error.ratesLoadFailed'));
      return null;
    } finally {
      setLoadingRates(false);
    }
  };

  // 新增模式的預設內容（今天、旅程預設幣別、平分全員）；草稿比對與「捨棄草稿」都以它為基準。
  const buildAddDefaults = useCallback(
    (fresh = false): ExpenseDraftSnapshot => {
      const activity = fresh ? undefined : initialActivity;
      const { currency: defaultCurrency, category } = expenseDefaults(
        currentUser?.id,
        defaultsTripId,
        baseCurrency,
        currencySettings
      ).read();
      const pinnedRate = getPinnedRate(currencySettings, defaultCurrency, baseCurrency);
      const splitState: SplitState = {};
      members.forEach((m) => {
        splitState[m.id] = { selected: true, value: '' };
      });
      return {
        form: {
          payer_id:
            members.find((member) => member.id === currentUser?.id)?.id ?? members[0]?.id ?? '',
          original_amount: '',
          currency: defaultCurrency,
          exchange_rate:
            defaultCurrency === baseCurrency ? '1.0' : pinnedRate != null ? String(pinnedRate) : '',
          description: fresh ? '' : (activity?.description ?? initialDescription ?? ''),
          category: activity?.category ?? category,
          date: activity?.date ?? toLocalDateInputValue(),
        },
        splitMode: 'equal',
        splitState,
        activityLink: activity?.link,
        itineraryDayIds: activity ? [activity.link.dayId] : [],
        tags: [],
        attachments: [],
      };
    },
    [
      members,
      currentUser,
      initialActivity,
      initialDescription,
      currencySettings,
      baseCurrency,
      defaultsTripId,
    ]
  );

  /**
   * 套用一份內容到表單。`expandFilled` 用於帶回草稿：使用者填過的分帳／標籤／行程日
   * 要看得見才能確認；乾淨的預設值則維持收合，保留「金額 → 描述 → 送出」的三步流程。
   */
  const applySnapshot = useCallback((snapshot: ExpenseDraftSnapshot, expandFilled: boolean) => {
    setForm(snapshot.form);
    setSplitMode(snapshot.splitMode);
    setSplitState(snapshot.splitState);
    setAttachments(snapshot.attachments);
    setActivityLink(snapshot.activityLink);
    setItineraryDayIds(snapshot.itineraryDayIds);
    setTags(snapshot.tags);
    setShowSplit(expandFilled && snapshot.splitMode !== 'equal');
    setShowAdvanced(
      expandFilled &&
        (snapshot.tags.length > 0 ||
          snapshot.itineraryDayIds.length > 0 ||
          snapshot.attachments.length > 0)
    );
  }, []);

  useEffect(() => {
    if (!open) {
      continued.current = false;
      earlyEdits.current = {};
    }
    if (open && preparing) {
      if (currentUser && draftTripId && !baselineRef.current) {
        const draft = loadExpenseDraft(draftTripId, Date.now(), baseCurrency);
        const { original_amount, category, description, currency } =
          draft?.form ?? buildAddDefaults().form;
        const edits = earlyEdits.current;
        setForm((prev) => ({
          ...prev,
          original_amount,
          category,
          description,
          currency,
          ...edits,
        }));
      }
      return;
    }
    if (open) {
      if (expense) {
        // Edit mode: Load existing expense data
        setForm({
          payer_id: expense.payer_id,
          original_amount: expense.original_amount.toString(),
          currency: expense.currency,
          exchange_rate: expense.exchange_rate.toString(),
          description: expense.description,
          category: expense.category || DEFAULT_CATEGORY,
          date: toDateInputValue(expense.date),
        });

        // Reconstruct split inputs from stored ledger shares. We don't persist the
        // split mode, so infer it: shares identical to an even split → 'equal'
        // (blank inputs), otherwise → 'amount' with each member's original amount.
        // 依成員順序排列：回存時 computeSplits 也按成員順序分配尾差。
        const splitMembers = members.filter((m) => expense.splits.some((s) => s.user_id === m.id));
        const { shares: originalShares, equal } = reconstructOriginalShares(
          expense.original_amount,
          splitMembers.map((m) => expense.splits.find((s) => s.user_id === m.id)!.share_amount)
        );
        const inferredMode: SplitMode = equal ? 'equal' : 'amount';
        setSplitMode(inferredMode);

        const initialSplits: SplitState = {};
        members.forEach((m) => {
          const index = splitMembers.indexOf(m);
          if (index >= 0) {
            initialSplits[m.id] = {
              selected: true,
              value: inferredMode === 'equal' ? '' : String(originalShares[index]),
            };
          } else {
            initialSplits[m.id] = { selected: false, value: '' };
          }
        });
        setSplitState(initialSplits);
        setAttachments(expense.attachments ?? []);
        // Load by stable ID, never by title, expense date or accounting day.
        const activityId = mode === 'edit' ? expense.activity_id : undefined;
        const day =
          activityId && itineraryDays?.find((d) => d.activities.some((a) => a.id === activityId));
        const originalLink = day && activityId ? { dayId: day.id, activityId } : recoveryActivity;
        setActivityLink(originalLink);
        setItineraryDayIds(expense.itinerary_day_ids ?? []);
        setTags(expense.tags ?? []);
        // 既有支出：非均分才展開分帳；有填過更多設定的內容才展開，避免編輯時表單又拉長。
        setShowSplit(inferredMode !== 'equal');
        setShowAdvanced(
          (expense.tags?.length ?? 0) > 0 ||
            (expense.itinerary_day_ids?.length ?? 0) > 0 ||
            (expense.attachments?.length ?? 0) > 0
        );
        // 關閉時要能分辨「沒動過」和「改到一半」，因此記下帶入當下的內容。
        baselineRef.current = {
          form: {
            payer_id: expense.payer_id,
            original_amount: expense.original_amount.toString(),
            currency: expense.currency,
            exchange_rate: expense.exchange_rate.toString(),
            description: expense.description,
            category: expense.category || DEFAULT_CATEGORY,
            date: toDateInputValue(expense.date),
          },
          splitMode: inferredMode,
          splitState: initialSplits,
          activityLink: originalLink,
          itineraryDayIds: expense.itinerary_day_ids ?? [],
          tags: expense.tags ?? [],
          attachments: expense.attachments ?? [],
        };
        setMoneyBaseline(baselineRef.current);
        setDraftRestored(false);
      } else {
        // 新增時帶入這趟上次記帳的幣別與分類，第一次則沿用旅程設定。
        // 描述可由呼叫端預填（如清單購物項的品名，「勾完→記一筆」）。
        // 匯率以旅程自訂值為優先，其次是即時匯率，僅基準幣使用 1.0。
        const defaults = buildAddDefaults(continued.current);
        baselineRef.current = defaults;
        // 上次未完成的內容優先帶回；成員可能已異動，分帳狀態要對齊目前成員。
        const draft = draftTripId
          ? alignDraft(loadExpenseDraft(draftTripId, Date.now(), baseCurrency), members, defaults)
          : null;
        const snapshot = draft ?? defaults;
        const edits = earlyEdits.current;
        earlyEdits.current = {};
        applySnapshot({ ...snapshot, form: { ...snapshot.form, ...edits } }, draft != null);
        setDraftRestored(draft != null);
      }

      setError('');
      // 新增模式且預設幣別是外幣又沒自訂匯率時，即時匯率回來後補進表單；
      // 只在匯率仍為空值（使用者沒動過）時補，避免蓋掉手動輸入。
      fetchExchangeRates().then((rates) => {
        if (mode !== 'add' || !rates) return;
        const defaultCurrency = baselineRef.current?.form.currency;
        if (!defaultCurrency) return;
        if (defaultCurrency === baseCurrency) return;
        if (getPinnedRate(currencySettings, defaultCurrency, baseCurrency) != null) return;
        const live = rates[defaultCurrency];
        if (!live) return;
        setForm((prev) =>
          prev.currency === defaultCurrency && prev.exchange_rate === ''
            ? { ...prev, exchange_rate: live.toString() }
            : prev
        );
        // 自動補上的匯率不是使用者的輸入，基準值同步跟上，否則空白表單會被當成「改過」。
        const baseline = baselineRef.current;
        if (baseline?.form.currency === defaultCurrency && baseline.form.exchange_rate === '') {
          baselineRef.current = {
            ...baseline,
            form: { ...baseline.form, exchange_rate: live.toString() },
          };
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 旅程設定與活動只影響開啟當下的預設值，重新整理不重置正在編輯的內容
  }, [
    open,
    preparing,
    mode,
    expense,
    members,
    currentUser,
    recoveryActivity,
    initialActivity,
    initialDescription,
  ]);

  const snapshot: ExpenseDraftSnapshot = {
    ledger: { baseCurrency, moneyScale: 2 },
    contractVersion: 2,
    form,
    splitMode,
    splitState,
    itineraryDayIds,
    activityLink,
    tags,
    attachments,
  };
  const serializedSnapshot = serializeExpenseDraft(snapshot);

  /**
   * 目前內容和開啟當下的原始內容是否不同（函式而非值：基準放在 ref，不在 render 期間讀取）。
   * 尚未帶入初始值（baseline 為 null）時一律當作沒改過，避免開啟瞬間就存下空草稿。
   */
  const isDirty = useCallback(() => {
    const baseline = baselineRef.current;
    return baseline != null && serializedSnapshot !== serializeExpenseDraft(baseline);
  }, [serializedSnapshot]);

  /**
   * 立刻把目前內容寫進草稿（關閉或切換旅行時呼叫，不等 debounce）。
   * 回傳是否真的留下草稿：沒改過或寫入失敗都是 false，呼叫端據此決定要不要提示。
   */
  const persistDraft = useCallback(() => {
    if (!draftTripId) return false;
    if (!isDirty()) {
      clearExpenseDraft(draftTripId);
      return false;
    }
    return saveExpenseDraft(draftTripId, snapshot);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshot 以序列化結果代表，避免每次 render 都換掉 callback
  }, [draftTripId, isDirty, serializedSnapshot]);

  /** 送出成功或使用者主動捨棄時清掉草稿。 */
  const clearDraft = useCallback(() => {
    if (draftTripId) clearExpenseDraft(draftTripId);
  }, [draftTripId]);

  /** 捨棄帶回的草稿，把表單還原成乾淨的預設值。 */
  const resetDraft = (fresh: boolean) => {
    clearDraft();
    if (fresh) continued.current = true;
    const defaults = buildAddDefaults(continued.current);
    const rate = exchangeRates[defaults.form.currency];
    if (!defaults.form.exchange_rate && rate) defaults.form.exchange_rate = String(rate);
    baselineRef.current = defaults;
    applySnapshot(defaults, false);
    setDraftRestored(false);
    setError('');
  };

  // 編輯途中也持續存檔，這樣重新整理或分頁被系統回收後草稿仍在；
  // debounce 避免每個按鍵都寫 localStorage。
  useEffect(() => {
    if (!open || preparing || !draftTripId) return;
    if (!isDirty()) {
      clearExpenseDraft(draftTripId);
      return;
    }
    const timer = setTimeout(() => saveExpenseDraft(draftTripId, snapshot), 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同上：以序列化結果代表 snapshot
  }, [open, preparing, draftTripId, isDirty, serializedSnapshot]);

  const evaluatedAmount = entryAmount(form.original_amount);
  const originalAmount = Number(evaluatedAmount);
  const hasValidAmount =
    Number.isFinite(originalAmount) &&
    originalAmount > 0 &&
    Number.isSafeInteger(Math.round(originalAmount * 100)) &&
    roundMoney(originalAmount) === originalAmount;
  const parsedExchangeRate = Number(form.exchange_rate);
  const hasValidExchangeRate =
    form.currency === baseCurrency ||
    (Number.isFinite(parsedExchangeRate) && parsedExchangeRate > 0);
  const exchangeRate =
    form.currency === baseCurrency ? 1 : hasValidExchangeRate ? parsedExchangeRate : 0;
  const converted = originalAmount * exchangeRate;
  const totalAmountTWD = roundMoney(converted);
  // The cap applies after conversion to the trip ledger, including same-currency entries.
  const exceedsAmountLimit =
    hasValidAmount && (!Number.isFinite(converted) || totalAmountTWD > MAX_EXPENSE_AMOUNT);
  const inputs = members.map((m) => ({
    id: m.id,
    selected: splitState[m.id]?.selected ?? false,
    value: splitState[m.id]?.value ?? '',
  }));
  const selected = inputs.filter((m) => m.selected);
  const anySelected = selected.length > 0;
  const split = computeSplits(splitMode, inputs, originalAmount, exchangeRate);
  const isValidSplit = split.balanced;

  let splitFeedback = '';
  if (!anySelected) {
    splitFeedback = tExpense('error.noMembersSelected');
  } else if (splitMode === 'percent' && hasValidAmount) {
    // Display the user's input. Only the original-currency calculation decides whether it balances.
    const total = Number(selected.reduce((sum, m) => sum + Number(m.value), 0).toPrecision(12));
    if (split.imbalance) {
      splitFeedback = tExpense(
        split.imbalance === 'over' ? 'split.percentExceeds' : 'split.percentShort',
        { total }
      );
    } else if (total > 100 || (total < 100 && selected.every((m) => m.value.trim() !== ''))) {
      splitFeedback = tExpense('split.percentAdjusted', { total });
    }
  } else if (split.imbalance && splitMode === 'shares') {
    splitFeedback = tExpense('split.zeroShares');
  } else if (split.imbalance && splitMode === 'amount') {
    const difference = Math.abs(roundMoney(originalAmount - split.allocatedOriginal));
    splitFeedback = tCommon(
      split.imbalance === 'over' ? 'error.splitExceedsTotal' : 'error.splitNotFullyAllocated',
      { difference: formatCurrency(difference, form.currency, locale) }
    );
  }

  const baseline = moneyBaseline;
  const preserveMoney =
    mode === 'edit' &&
    !!expense &&
    !!baseline &&
    ['payer_id', 'original_amount', 'currency', 'exchange_rate'].every(
      (k) => form[k as keyof typeof form] === baseline.form[k as keyof typeof form]
    ) &&
    splitMode === baseline.splitMode &&
    JSON.stringify(splitState) === JSON.stringify(baseline.splitState);

  const suggestedDescription = t(getCategory(form.category)?.nameKey ?? 'category.other');
  const buildSubmitData = (): ExpenseFormData | null => {
    const preserve = preserveMoney;
    // Every blocked state already has a field-specific explanation in the form.
    if (
      !preserve &&
      (!hasValidAmount || exceedsAmountLimit || !hasValidExchangeRate || !isValidSplit)
    )
      return null;
    const finalSplits = preserve
      ? expense!.splits.map((s) => ({ user_id: s.user_id, share_amount: s.share_amount }))
      : selected.map((m) => ({
          user_id: m.id,
          share_amount: split.twd[m.id], // converted ledger share
        }));

    if (finalSplits.length === 0) {
      setError(tExpense('error.noMembersSelected'));
      return null;
    }

    return {
      ...form,
      description:
        mode === 'add' && !form.description.trim() ? suggestedDescription : form.description,
      original_amount: preserve ? form.original_amount : evaluatedAmount!,
      exchange_rate: form.currency === baseCurrency ? '1' : form.exchange_rate,
      preserve_money: preserve,
      base_currency: baseCurrency,
      contractVersion: 2,
      expected_revision: expense?.revision,
      splits: finalSplits,
      attachments,
      ...(mode === 'edit'
        ? activityLink?.activityId !== baseline?.activityLink?.activityId
          ? { itinerary_activity: activityLink ?? null }
          : {}
        : activityLink
          ? { itinerary_activity: activityLink }
          : {}),
      itinerary_day_ids: itineraryDayIds,
      tags,
    };
  };

  // Switching split mode clears per-member inputs (a value means different
  // things across modes) but keeps who's selected. ToggleGroup emits '' when
  // the active item is re-clicked — ignore that so a mode stays chosen.
  const handleModeChange = (next: string) => {
    if (!next) return;
    setSplitMode(next as SplitMode);
    setSplitState((prev) => {
      const cleared: SplitState = {};
      for (const id of Object.keys(prev)) {
        cleared[id] = { selected: prev[id].selected, value: '' };
      }
      return cleared;
    });
  };

  const handleSplitToggle = (userId: string) => {
    setSplitState((prev) => ({
      ...prev,
      [userId]: {
        ...prev[userId],
        selected: !prev[userId]?.selected,
        value: '', // reset the per-member input when toggling
      },
    }));
  };

  const handleValueChange = (userId: string, value: string) => {
    setSplitState((prev) => ({
      ...prev,
      [userId]: {
        ...prev[userId],
        selected: true,
        value,
      },
    }));
  };

  const handleSelectAll = () => {
    const allSelected = members.every((m) => splitState[m.id]?.selected);
    const newState: SplitState = {};
    members.forEach((m) => {
      newState[m.id] = { selected: !allSelected, value: '' };
    });
    setSplitState(newState);
  };

  // 關聯行程日可複選：勾選加入、取消移除。多天時金額於每日花費平均分攤（見 lib/tripStats）。
  const handleItineraryDayToggle = (dayId: string) => {
    setItineraryDayIds((prev) =>
      prev.includes(dayId) ? prev.filter((id) => id !== dayId) : [...prev, dayId]
    );
  };

  return {
    form,
    setForm,
    changeEntry,
    hasEarlyEdits: () => Object.keys(earlyEdits.current).length > 0,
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
    detachActivity: (removeDay: boolean) => {
      if (removeDay) setItineraryDayIds((ids) => ids.filter((id) => id !== activityLink?.dayId));
      setActivityLink(undefined);
    },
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
    saveDefaults: expenseDefaults(currentUser?.id, defaultsTripId, baseCurrency, currencySettings)
      .save,
    handleModeChange,
    handleSplitToggle,
    handleValueChange,
    handleSelectAll,
    handleItineraryDayToggle,
    isDirty,
    draftEnabled: draftTripId != null,
    draftRestored,
    persistDraft,
    clearDraft,
    discardDraft: () => resetDraft(false),
    startAnother: () => resetDraft(true),
    resumeDraft: () => setDraftRestored(false),
  };
}
