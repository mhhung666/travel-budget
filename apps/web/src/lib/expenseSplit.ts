/**
 * 分帳計算（純函式，無 I/O，可單元測試 — 比照 lib/settlement.ts / lib/budget.ts）。
 *
 * 四種分帳方式，輸入皆以「原幣」金額為基準，最後換算成 TWD 儲存於 Expense.splits[].shareAmount：
 *  - equal   均分：選取的成員平均分攤。
 *  - amount  指定金額：每人填原幣金額；留空者均分剩餘（沿用既有的便利行為）。
 *  - percent 百分比：每人填百分比；留空者均分剩餘百分比；share = 總額 × pct / 100。
 *  - shares  份數：每人填權重（預設 1）；share = 總額 × 權重 / 總權重。
 *
 * 平衡判定一律在原幣進行（避免匯率放大誤差）。手填超額、填完仍有餘額，
 * 或全員明填零都不平衡。留空與明填零的含義不同。
 * 判定平衡後，分攤會重新以最大餘數法分配（lib/money.ts），保證加總剛好等於總額。
 */

import { allocateMoney, roundMoney, SPLIT_TOLERANCE } from '@/lib/money';

export type SplitMode = 'equal' | 'amount' | 'percent' | 'shares';

export interface SplitMemberInput {
  id: string;
  selected: boolean;
  /** 輸入框原始字串；含義依模式而定（金額／百分比／份數）。equal 模式忽略。 */
  value: string;
}

export interface SplitComputation {
  /** 每位成員分攤（原幣） */
  original: Record<string, number>;
  /** 每位成員分攤（TWD = 原幣 × 匯率） */
  twd: Record<string, number>;
  /** 已分配原幣總額（選取成員加總） */
  allocatedOriginal: number;
  /** 已分配 TWD 總額 */
  allocatedTWD: number;
  /** 是否與總額平衡（含容差）；未選任何人視為不平衡 */
  balanced: boolean;
  /** 不平衡方向，供提示文案使用 */
  imbalance: 'over' | 'under' | null;
}

function num(s: string): number {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

export function computeLedgerSplits(
  mode: SplitMode,
  members: SplitMemberInput[],
  originalAmount: number,
  exchangeRate: number
): Omit<SplitComputation, 'twd' | 'allocatedTWD'> & {
  ledger: Record<string, number>;
  allocatedLedger: number;
} {
  const selected = members.filter((m) => m.selected);
  const original: Record<string, number> = {};
  for (const m of members) original[m.id] = 0;

  if (selected.length > 0 && originalAmount > 0) {
    if (mode === 'equal') {
      const per = originalAmount / selected.length;
      for (const m of selected) original[m.id] = per;
    } else if (mode === 'shares') {
      const weights = selected.map((m) => (m.value.trim() === '' ? 1 : Math.max(0, num(m.value))));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      if (totalWeight > 0) {
        selected.forEach((m, i) => {
          original[m.id] = (originalAmount * weights[i]) / totalWeight;
        });
      }
    } else {
      // amount / percent 共用「手動值 + 留空均分剩餘」邏輯，差別只在單位
      const isPercent = mode === 'percent';
      const totalUnits = isPercent ? 100 : originalAmount;

      const manual = selected.filter((m) => m.value.trim() !== '');
      const auto = selected.filter((m) => m.value.trim() === '');
      const manualSum = manual.reduce((a, m) => a + num(m.value), 0);
      const remaining = totalUnits - manualSum;
      const perAuto = auto.length > 0 ? Math.max(0, remaining) / auto.length : 0;

      const toOriginal = (units: number) => (isPercent ? (originalAmount * units) / 100 : units);
      for (const m of manual) original[m.id] = toOriginal(num(m.value));
      for (const m of auto) original[m.id] = toOriginal(perAuto);
    }
  }

  const rawAllocated = selected.reduce((a, m) => a + (original[m.id] || 0), 0);

  // 容差只吸收小數位／浮點誤差（見 lib/money.ts）；使用者真的少分的金額算不平衡。
  let balanced = false;
  let imbalance: 'over' | 'under' | null = null;
  if (selected.length > 0 && originalAmount > 0) {
    // 先收斂到分再比較，否則 33.33% × 3 的浮點餘數會剛好超出一分的容差。
    const diff = roundMoney(rawAllocated - originalAmount);
    // 全部明填零時連一分都沒有分配。不能讓一分的容差把這種輸入變成均分。
    if (rawAllocated > 0 && Math.abs(diff) <= SPLIT_TOLERANCE) balanced = true;
    else imbalance = diff > 0 ? 'over' : 'under';
  }

  // 平衡就必須「剛好」分完：容差內的尾差要落到某個人身上，否則結算會留下
  // 沒有對應債務人的餘額（1,000 元分攤 500/499，還完款仍有 1 元應收）。
  if (balanced) {
    const shares = allocateMoney(
      originalAmount,
      selected.map((m) => original[m.id] || 0)
    );
    selected.forEach((m, i) => {
      original[m.id] = shares[i];
    });
  } else {
    for (const m of selected) original[m.id] = roundMoney(original[m.id] || 0);
  }
  const allocatedOriginal = roundMoney(selected.reduce((a, m) => a + (original[m.id] || 0), 0));

  const ledger: Record<string, number> = {};
  for (const m of members) ledger[m.id] = roundMoney((original[m.id] || 0) * exchangeRate);
  // 帳本基準金額供結算與統計加總，換算後同樣要剛好等於整筆金額。
  if (balanced) {
    const ledgerShares = allocateMoney(
      originalAmount * exchangeRate,
      selected.map((m) => original[m.id] || 0)
    );
    selected.forEach((m, i) => {
      ledger[m.id] = ledgerShares[i];
    });
  }
  const allocatedLedger = roundMoney(selected.reduce((a, m) => a + (ledger[m.id] || 0), 0));

  return { original, ledger, allocatedOriginal, allocatedLedger, balanced, imbalance };
}

/** Legacy result keys remain stable for existing TWD clients. */
export function computeSplits(
  mode: SplitMode,
  members: SplitMemberInput[],
  originalAmount: number,
  exchangeRate: number
): SplitComputation {
  const { ledger, allocatedLedger, ...result } = computeLedgerSplits(
    mode,
    members,
    originalAmount,
    exchangeRate
  );
  return { ...result, twd: ledger, allocatedTWD: allocatedLedger };
}

/**
 * 編輯既有支出時，由儲存的 TWD 分攤重建原幣分攤輸入。
 *
 * 不能逐筆「TWD ÷ 匯率」再取位數：TWD 只存到分，除以低匯率（KRW 0.023）後每人
 * 誤差可達數十韓元，加總就不等於原幣總額，未改任何欄位也無法儲存；JPY 取整也會
 * 丟掉份數／百分比模式產生的小數。改以原幣總額按 TWD 分攤比例用最大餘數法分配，
 * 加總必定剛好等於原幣總額，回存時由 computeSplits 算回相同的 TWD 分攤。
 */
export function reconstructOriginalShares(originalAmount: number, twdShares: number[]) {
  const shares = allocateMoney(originalAmount, twdShares);
  // 只有與「均分」算出的結果完全相同時才推回均分模式，否則尾差落點不同會改動分攤。
  const evenly = allocateMoney(
    originalAmount,
    twdShares.map(() => 1)
  );
  const equal = shares.length > 0 && shares.every((share, i) => share === evenly[i]);
  return { shares, equal };
}
