'use client';
import { TripRefreshIndicator } from './TripRefreshIndicator';
import { BackgroundRefreshContext } from '@/components/common/QueryFeedback';
import { QueryStatus } from '@/components/common/QueryStatus';
import { QueryReadDialog } from '@/components/common/QueryReadDialog';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { TripLedgerProvider } from './LedgerCurrency';
import { ExpenseFormSheet, BudgetDialog } from '@/components/trips/DeferredDialogs';
import {
  ArrowLeft,
  ChevronRight,
  History,
  MoreHorizontal,
  NotebookPen,
  Settings,
  Wallet,
} from 'lucide-react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { ROUTES } from '@/constants/routes';
import { formatCurrency } from '@/constants/currencies';
import { useTripSpace } from '@/hooks/useTripSpace';
import { cn } from '@/lib/utils';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { TripSpaceProvider, type AddExpensePrefill } from './TripSpaceContext';
import { usePersonalBudget } from './usePersonalBudget';
import { tripEstimate } from '../tripCardFormat';

/**
 * 行程空間殼（trips/[id]/layout.tsx 掛載，換分頁不重繪）：
 * - 頁首列：返回鍵 + 行程名 + 鈴鐺（行動端，AppShell 頂列在空間內隱藏）+「更多」選單
 *   （預算／活動紀錄／行程設定 — 低頻功能不佔分頁）。
 * - 分頁列：行程／支出／相簿／結算 四顆主分頁，窄版可換行、`aria-current` 標記現在位置。
 *   隨手記／清單收進「行程」、單趟花費分析收進「支出」的子分頁列（見 tabs 的 subs），
 *   各子頁 URL 不變，深連結與分享連結照舊。
 * - 常駐摘要條：我的分攤支出（有個人預算時加進度條），跨分頁常駐。
 * - 新增支出表單留在 shell 層供旅行內操作；跨頁快速記帳由 AppShell 全域入口負責。
 */
// mounted 判斷（server↔client hydration guard）用：外部 store 永不變化，只是藉
// useSyncExternalStore 的 getServerSnapshot/getSnapshot 落差取得「已 hydrate」訊號，
// 避免在 effect 內直接 setState 觸發連鎖重繪。
const subscribeNever = () => () => {};

export function TripSpaceShell({
  tripId,
  children,
}: {
  tripId: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const tTrip = useTranslations('trip');
  const tTrips = useTranslations('trips');
  const tBudget = useTranslations('budget');
  const locale = useLocale();

  // `trip` 來自 client-only 的 React Query 快取（SSR 時永遠沒有值，rehydrate 後才可能有）。
  // 若直接依 trip/isLoading 分支，server HTML 與首次 client paint 會對不上（div↔h1、skeleton 有無）
  // 而觸發 hydration mismatch。掛載前一律走 skeleton 分支，確保首屏兩邊一致。
  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false
  );

  const {
    trip,
    isLoading,
    members,
    currentUser,
    isMember: hasMembership,
    formQuery,
    formReady,
    shellQuery,
    itineraryDays,
    existingTags,
    budgetProgress,
    addExpenseDialog,
    budgetDialog,
    handleAddExpense,
    handleSetBudget,
  } = useTripSpace(tripId);
  const isMember = mounted && hasMembership;
  const personal = usePersonalBudget(
    isMember && !shellQuery.isError ? trip : undefined,
    shellQuery.dataUpdatedAt
  );
  const estimate = personal?.display;

  // 隨手記／相簿為成員限定（無公開分享路由），分享連結訪客不顯示這兩項。
  // subs＝該主分頁的子分頁列；主分頁自己也列在 subs 第一項（第一顆子分頁＝主分頁落點）。
  // TRIP_DETAIL 是所有子路由的前綴，故一律 exact 比對。
  type TabLink = { href: string; label: string; exact?: boolean };
  const notes = { href: ROUTES.TRIP_NOTES(tripId), label: tTrip('tabs.notes') };
  const tabs: (TabLink & { subs?: TabLink[] })[] = [
    {
      href: ROUTES.TRIP_DETAIL(tripId),
      label: tTrip('tabs.itinerary'),
      exact: true,
      subs: [
        { href: ROUTES.TRIP_DETAIL(tripId), label: tTrip('tabs.dailyItinerary'), exact: true },
        ...(isMember ? [notes] : []),
        { href: ROUTES.TRIP_CHECKLISTS(tripId), label: tTrip('tabs.checklists') },
      ],
    },
    {
      href: ROUTES.TRIP_EXPENSES(tripId),
      label: tTrip('tabs.expenses'),
      subs: [
        { href: ROUTES.TRIP_EXPENSES(tripId), label: tTrip('tabs.expenseList') },
        { href: ROUTES.TRIP_STATS(tripId), label: tTrip('tabs.spendingAnalysis') },
      ],
    },
    ...(isMember ? [{ href: ROUTES.TRIP_ALBUM(tripId), label: tTrip('tabs.album') }] : []),
    // 待收／待付與還款紀錄同在結算頁，無子分頁
    { href: ROUTES.TRIP_SETTLEMENT(tripId), label: tTrip('tabs.settlement') },
  ];

  const isLinkActive = (link: TabLink) =>
    link.exact ? pathname === link.href : pathname.startsWith(link.href);

  const isTabActive = (tab: (typeof tabs)[number]) =>
    tab.subs ? tab.subs.some(isLinkActive) : isLinkActive(tab);

  // 現在所在主分頁的子分頁列（只有一顆時不值得佔一排）
  const activeSubs = tabs.find(isTabActive)?.subs;
  const subTabs = activeSubs && activeSubs.length > 1 ? activeSubs : null;
  const showNotesShortcut = isMember && !subTabs?.some((tab) => tab.href === notes.href);

  // 「更多」頁（活動紀錄／行程設定）不在分頁列上，返回鍵先回行程空間；
  // 分頁本身互為同層，返回鍵離開空間回行程列表。
  const onMorePage =
    pathname.startsWith(ROUTES.TRIP_ACTIVITY(tripId)) ||
    pathname.startsWith(ROUTES.TRIP_SETTINGS(tripId));
  const backTarget = onMorePage ? ROUTES.TRIP_DETAIL(tripId) : ROUTES.TRIPS;
  const [isCompact, setIsCompact] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const compactAt = useRef(64);
  const isFinancialContext =
    pathname.startsWith(ROUTES.TRIP_EXPENSES(tripId)) ||
    pathname.startsWith(ROUTES.TRIP_SETTLEMENT(tripId)) ||
    pathname.startsWith(ROUTES.TRIP_STATS(tripId));

  useEffect(() => {
    // 進出門檻差需大於收合高度，避免短頁在捲動位置被夾回來時反覆切換。
    const updateCompactMode = () => {
      const y = window.scrollY;
      const threshold = compactAt.current;
      setIsCompact((prev) => y > (prev ? 8 : threshold));
    };
    updateCompactMode();
    window.addEventListener('scroll', updateCompactMode, { passive: true });
    return () => window.removeEventListener('scroll', updateCompactMode);
  }, []);

  // 把 sticky 頁首的實際高度（隨 compact mode／摘要條改變）提供給頁內的次級 sticky 列，
  // 例如行程頁的日期快速切換，讓它貼在頁首下緣。
  const rootRef = useRef<HTMLDivElement>(null);
  const stickyHeaderRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    const header = stickyHeaderRef.current;
    if (!root || !header || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const unit = parseFloat(getComputedStyle(root).fontSize);
      // At large font sizes the three sticky bars could cover most of the screen.
      root.toggleAttribute(
        'data-short-viewport',
        window.innerHeight < 32 * unit || header.offsetHeight > window.innerHeight / 2
      );
      const summaryHeight = summaryRef.current?.offsetHeight;
      if (summaryHeight) compactAt.current = Math.max(64, summaryHeight + unit + 8);
      const height = getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
      root.style.setProperty('--trip-space-header-height', `${height}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const openAddExpense = addExpenseDialog.openDialog;
  const openBudget = isMember ? budgetDialog.openDialog : undefined;
  // The form and its metadata placeholder are separate, lazily mounted dialogs.
  // Keep one return target across both so Esc can return to the activity button.
  const expenseTrigger = useRef<HTMLElement | null>(null);
  const closeAddExpense = () => {
    addExpenseDialog.closeDialog();
    const trigger = expenseTrigger.current;
    expenseTrigger.current = null;
    if (!trigger) return;
    requestAnimationFrame(() => {
      if (trigger.isConnected && document.activeElement === document.body) {
        trigger.focus({ preventScroll: true });
      }
    });
  };
  const contextValue = useMemo(
    () => ({
      openBudget,
      memberId: isMember ? currentUser?.id : undefined,
      openAddExpense: (prefill?: AddExpensePrefill) => {
        const focused = document.activeElement;
        expenseTrigger.current =
          focused instanceof HTMLElement && rootRef.current?.contains(focused) ? focused : null;
        openAddExpense(prefill);
      },
    }),
    [openAddExpense, openBudget, currentUser?.id, isMember]
  );

  // PWA「記一筆」捷徑（/quick-add → /trips/[id]?add=expense）：成員身分確認後
  // 直接開新增支出，並把參數自網址剝掉避免重整/分享時重複觸發。
  // 用 window.location 而非 useSearchParams，免去 Suspense 邊界需求。
  const isMemberReady = isMember;
  useEffect(() => {
    if (!isMemberReady) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('add') === 'expense') {
      url.searchParams.delete('add');
      window.history.replaceState(null, '', url);
      openAddExpense();
    }
  }, [isMemberReady, openAddExpense]);

  const { total, totalSpent } = budgetProgress;
  const overBudget = total !== null && totalSpent > total;
  const percent = total !== null && total > 0 ? Math.min((totalSpent / total) * 100, 100) : 0;

  return (
    <TripLedgerProvider value={trip?.ledger?.baseCurrency ?? null}>
      <TripSpaceProvider value={contextValue} personal={personal}>
        <div ref={rootRef} className="trip-space flex min-h-full flex-col">
          {/* 空間頁首 + 分頁列 + 摘要條：sticky（行動端置頂；桌機貼在 AppShell 頂列下方） */}
          <div
            ref={stickyHeaderRef}
            className="trip-space-header sticky top-[var(--offline-inset,0px)] z-40 border-b bg-background pt-[max(0px,env(safe-area-inset-top)-var(--offline-inset,0px))] md:top-[calc(4rem+var(--offline-inset,0px))]"
          >
            <div className="container mx-auto max-w-6xl px-2 sm:px-4">
              {/* 頁首列 */}
              <div
                className={cn(
                  'trip-space-title flex items-center gap-1',
                  isCompact ? 'min-h-11' : 'min-h-12'
                )}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={
                    onMorePage ? tTrips('detail.backToTrip') : tTrips('detail.backToTrips')
                  }
                  onClick={() => router.push(backTarget)}
                >
                  <ArrowLeft className="h-5 w-5" />
                </Button>

                {mounted && trip ? (
                  <h1 className="min-w-0 flex-1 text-base font-semibold [overflow-wrap:anywhere]">
                    {trip.name}{' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      {trip.ledger?.baseCurrency}
                    </span>
                  </h1>
                ) : (
                  <div className="min-w-0 flex-1">
                    {(!mounted || isLoading) && <Skeleton className="h-5 w-32" />}
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-[4px]">
                  {showNotesShortcut && (
                    <Link
                      href={notes.href}
                      className="trip-notes-link inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-1 text-sm font-medium text-[var(--ticket)] hover:bg-muted"
                    >
                      <NotebookPen aria-hidden className="size-4 shrink-0" />
                      {notes.label}
                    </Link>
                  )}
                  {/* AppShell 頂列在行程空間內於行動端隱藏，鈴鐺移到這裡（桌機仍在頂列） */}
                  <span className="md:hidden">
                    <NotificationBell />
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11"
                        aria-label={tTrip('more')}
                      >
                        <MoreHorizontal className="h-5 w-5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {isMember && (
                        <DropdownMenuItem onClick={() => budgetDialog.openDialog()}>
                          <Wallet className="mr-2 h-4 w-4" />
                          {tBudget('title')}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => router.push(ROUTES.TRIP_ACTIVITY(tripId))}>
                        <History className="mr-2 h-4 w-4" />
                        {tTrip('viewActivity')}
                      </DropdownMenuItem>
                      {isMember && (
                        <DropdownMenuItem onClick={() => router.push(ROUTES.TRIP_SETTINGS(tripId))}>
                          <Settings className="mr-2 h-4 w-4" />
                          {tTrip('settings')}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              {/* 放大字級後仍能直接看見所在分頁 */}
              <nav
                aria-label={tTrip('tabs.label')}
                className="trip-main-tabs -mb-px flex flex-wrap"
              >
                {tabs.map((tab) => {
                  const active = isTabActive(tab);
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex min-h-11 min-w-11 items-center justify-center border-b-2 px-4 text-sm font-medium transition-colors',
                        active
                          ? 'border-primary text-foreground'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {tab.label}
                    </Link>
                  );
                })}
              </nav>

              {/* 子分頁列：隨手記／清單、花費分析收在所屬主分頁下 */}
              {subTabs && (
                <nav aria-label={tTrip('tabs.subLabel')} className="flex flex-wrap border-t">
                  {subTabs.map((sub) => {
                    const active = isLinkActive(sub);
                    // 外層 Link 撐滿 44px 觸控高度，視覺膠囊留在內層 span，不增加視覺份量
                    return (
                      <Link
                        key={sub.href}
                        href={sub.href}
                        aria-current={active ? 'page' : undefined}
                        className="group flex min-h-11 min-w-11 items-center px-0.5"
                      >
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                            // 選取態不用 text-primary：淺色模式在 primary/10 底上對比僅 4.29:1
                            active
                              ? 'bg-primary/10 text-foreground ring-1 ring-inset ring-primary/40'
                              : 'text-muted-foreground group-hover:bg-muted group-hover:text-foreground'
                          )}
                        >
                          {sub.href === notes.href && (
                            <NotebookPen aria-hidden className="size-4 shrink-0" />
                          )}
                          {sub.label}
                        </span>
                      </Link>
                    );
                  })}
                </nav>
              )}
            </div>

            {/* 個人資訊不出現在公開分享：只有正式成員看到自己的分攤支出與預算。 */}
            {isMember && (
              <div
                ref={summaryRef}
                className={cn(
                  'trip-summary border-t bg-muted/40',
                  isCompact && !isFinancialContext && 'hidden md:block'
                )}
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => openBudget?.()}
                  className="container mx-auto flex min-h-11 w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-1 text-left text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [overflow-wrap:anywhere]"
                >
                  {/* 口徑：每筆支出分攤給本人的金額，不含代墊他人的部分（見結算頁）。 */}
                  <span className="min-w-0 text-muted-foreground" title={tBudget('shareHint')}>
                    {tBudget('totalSpent')}{' '}
                    <span className="font-semibold tabular-nums text-foreground">
                      {formatCurrency(totalSpent, trip?.ledger?.baseCurrency ?? 'TWD', locale)}
                    </span>
                    {estimate?.spent != null && (
                      <span
                        className="ml-2 inline-block text-xs tabular-nums"
                        title={tBudget('paceHistorical')}
                      >
                        <span className="sr-only">{tBudget('paceHistorical')} </span>
                        {tripEstimate(estimate.spent, estimate.currency, locale)}
                      </span>
                    )}
                  </span>
                  <span className="flex min-w-0 items-center gap-1 text-sm font-medium tabular-nums">
                    {total !== null ? (
                      <span className={overBudget ? 'text-destructive-text' : 'text-foreground'}>
                        {tBudget('myTotal')}{' '}
                        {formatCurrency(total, trip?.ledger?.baseCurrency ?? 'TWD', locale)} ·{' '}
                        {overBudget
                          ? `${tBudget('overBudget')} ${formatCurrency(totalSpent - total, trip?.ledger?.baseCurrency ?? 'TWD', locale)}`
                          : `${tBudget('remaining')} ${formatCurrency(total - totalSpent, trip?.ledger?.baseCurrency ?? 'TWD', locale)}`}
                      </span>
                    ) : (
                      <span className="text-[var(--ticket)]">{tBudget('empty.cta')}</span>
                    )}
                    <ChevronRight aria-hidden className="size-4 shrink-0" />
                  </span>
                </button>
                {total !== null && total > 0 && (
                  <div
                    role="progressbar"
                    aria-label={tBudget('title')}
                    aria-valuemin={0}
                    aria-valuemax={total}
                    aria-valuenow={Math.min(totalSpent, total)}
                    className="mx-auto h-1 w-[calc(100%-2rem)] max-w-[70rem] overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className={cn('h-full', overBudget ? 'bg-destructive-text' : 'bg-primary')}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                )}
              </div>
            )}
            <div className="relative">
              <TripRefreshIndicator tripId={tripId} />
            </div>
          </div>

          <BackgroundRefreshContext.Provider value={true}>
            <div className="relative flex-1">
              <QueryStatus
                query={
                  mounted
                    ? shellQuery
                    : {
                        data: undefined,
                        isFetching: true,
                        refetch: shellQuery.refetch,
                      }
                }
              />
              {children}
            </div>
          </BackgroundRefreshContext.Provider>

          {/* 空間層級 Dialogs：新增支出（旅行內 CTA／工具列共用）、預算 */}
          {addExpenseDialog.open && (
            <>
              {/* Start the requested chunk in parallel with metadata; only the read dialog is visible until ready. */}
              <ExpenseFormSheet
                preload
                mode="add"
                personalBudget={
                  trip ? { total: trip.budget?.total ?? null, spent: trip.total_spent } : undefined
                }
                tripId={tripId}
                open={formReady}
                onClose={closeAddExpense}
                onSubmit={handleAddExpense}
                members={members}
                currentUser={currentUser}
                itineraryDays={itineraryDays}
                existingTags={existingTags}
                initialActivity={addExpenseDialog.data?.activity}
                initialDescription={addExpenseDialog.data?.description}
                currencySettings={trip?.currency_settings ?? null}
                defaultsTripId={trip?.id}
                tripName={trip?.name}
              />
              {!formReady && <QueryReadDialog query={formQuery} onClose={closeAddExpense} />}
            </>
          )}

          {budgetDialog.open && (
            <BudgetDialog
              open
              onClose={budgetDialog.closeDialog}
              onSubmit={handleSetBudget}
              budget={trip?.budget ?? null}
              revision={trip?.budget_revision}
              legacyBudget={trip?.legacy_budget ?? null}
            />
          )}
        </div>
      </TripSpaceProvider>
    </TripLedgerProvider>
  );
}
