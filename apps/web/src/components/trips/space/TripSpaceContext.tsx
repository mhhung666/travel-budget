'use client';

import { createContext, useContext } from 'react';
import type { PersonalBudget } from '@travel-budget/contracts';

const PersonalBudgetContext = createContext<PersonalBudget | null>(null);
export const useBudgetSnapshot = () => useContext(PersonalBudgetContext);

/** 開新增支出時可帶入的預填欄位（購物清單或行程活動）。 */
export interface AddExpensePrefill {
  description?: string;
  activity?: import('@travel-budget/contracts').ActivityExpenseDefaults;
}

/**
 * Cross-tab actions provided by the trip-space shell (trips/[id]/layout.tsx).
 *
 * The shell owns the add-expense dialog so the flow is reachable from every
 * tab (mobile FAB); the expenses tab consumes `openAddExpense` for its own
 * toolbar button instead of mounting a second dialog. 亦供清單分頁的購物項
 * 勾選後「記一筆」帶入品名（`prefill.description`）。
 */
export interface TripSpaceActions {
  memberId?: string;
  /** Layout hints only. The destination reads own the actual rows, totals and empty states. */
  expenseCount?: number;
  statsLayout?:
    | { kind: 'empty'; dayRows: number; memberRows: number; hasDates: boolean }
    | { kind: 'group'; dayRows: number; memberRows: number }
    | { kind: 'soloMultiple' }
    | { kind: 'single'; dayRows: number; multiDay: boolean };
  openBudget?: () => void;
  openAddExpense: (prefill?: AddExpensePrefill) => void;
}

const TripSpaceContext = createContext<TripSpaceActions | null>(null);

export function TripSpaceProvider({
  value,
  personal = null,
  children,
}: {
  value: TripSpaceActions;
  personal?: PersonalBudget | null;
  children: React.ReactNode;
}) {
  return (
    <TripSpaceContext.Provider value={value}>
      <PersonalBudgetContext.Provider value={personal}>{children}</PersonalBudgetContext.Provider>
    </TripSpaceContext.Provider>
  );
}

export const useOpenBudget = () => useContext(TripSpaceContext)?.openBudget;

export function useTripSpaceActions(): TripSpaceActions {
  const ctx = useContext(TripSpaceContext);
  if (!ctx) {
    throw new Error('useTripSpaceActions 必須在 trips/[id] layout（TripSpaceShell）內使用');
  }
  return ctx;
}
