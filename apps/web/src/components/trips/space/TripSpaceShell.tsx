'use client';
import { NavigationPreview } from '@/components/common/NavigationPreview';
import { tripTabSkeleton } from '@/components/skeletons';
import { TripRefreshIndicator } from './TripRefreshIndicator';
import { QueryStatus } from '@/components/common/QueryStatus';
import { QueryFeedbackGroup } from '@/components/common/QueryFeedback';
import { QueryReadDialog } from '@/components/common/QueryReadDialog';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLinkStatus } from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthenticatedSession } from '@/components/providers/QueryProvider';
import { useHydrated } from '@/hooks/usePageLoading';
import { tripKeys } from '@/hooks/queries/keys';
import { TripNotFoundError } from '@/hooks/queries/fetcher';
import type { TripWithMembers } from '@/types';
import { TripLedgerProvider } from './LedgerCurrency';
import { ExpenseFormSheet, BudgetDialog } from '@/components/trips/DeferredDialogs';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpToLine,
  Bell,
  ChevronRight,
  History,
  MoreHorizontal,
  NotebookPen,
  UsersRound,
  Settings,
  Wallet,
} from 'lucide-react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useTripTabNavigation } from '@/hooks/queries/useTripTabNavigation';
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
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { NotificationBell, type InboxLauncher } from '@/components/notifications/NotificationBell';
import {
  TripSpaceProvider,
  type AddExpensePrefill,
  type TripSpaceActions,
} from './TripSpaceContext';
import { usePersonalBudget } from './usePersonalBudget';
import { focusTripMembers } from './memberAnchor';
import { tripColumns, tripPaneForPath } from './tripLayout';
import { tripEstimate } from '../tripCardFormat';

const bottomControlsKey = 'travel-budget:bottom-trip-controls';

function useBottomControls() {
  const [bottom, setBottom] = useState(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem(bottomControlsKey) === '1';
    } catch {
      return false;
    }
  });
  function toggle() {
    setBottom(!bottom);
    try {
      if (bottom) localStorage.removeItem(bottomControlsKey);
      else localStorage.setItem(bottomControlsKey, '1');
    } catch {
      // The layout switch still works for this trip if storage is unavailable.
    }
  }
  return { bottom, toggle };
}

// The pending label and the link must occupy the same slot before and after authorization.
const tabClass =
  'relative flex min-h-11 min-w-11 items-center justify-center border-b-2 px-2 py-[6px] text-center text-sm font-medium transition-none [overflow-wrap:anywhere] md:px-4';

function PendingLink({ preparing, label }: { preparing: boolean; label: string }) {
  const t = useTranslations('trip.tabs');
  const { pending } = useLinkStatus();
  // A cold read holds navigation briefly. Cache hits go straight through Link.
  if (!preparing && !pending) return null;
  return (
    <span
      role="status"
      className="trip-tab-pending pointer-events-none absolute bottom-[2px] left-1/2 -translate-x-1/2"
    >
      <span aria-hidden className="flex gap-[3px] motion-safe:animate-pulse">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-[3px] rounded-full bg-current" />
        ))}
      </span>
      <span className="sr-only">{t('opening', { tab: label })}</span>
    </span>
  );
}

/**
 * 行程空間殼（trips/[id]/layout.tsx 掛載，換分頁不重繪）：
 * - 手機版通知放在「更多」選單，未讀提示留在頁首。桌機共用 AppShell 的鈴鐺。
 * - 共用一層分頁，保留原網址與分享連結。成員可從標題列開隨手記與成員管理。
 * - 常駐摘要條：我的分攤支出（有個人預算時加進度條），跨分頁常駐。
 * - 新增支出表單留在 shell 層供旅行內操作；跨頁快速記帳由 AppShell 全域入口負責。
 */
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
  const desktop = useMediaQuery('(min-width: 768px)');

  // `trip` 來自 client-only 的 React Query 快取（SSR 時永遠沒有值，rehydrate 後才可能有）。
  // 若直接依 trip/isLoading 分支，server HTML 與首次 client paint 會對不上（div↔h1、skeleton 有無）
  // 而觸發 hydration mismatch。掛載前一律走 skeleton 分支，確保首屏兩邊一致。
  const mounted = useHydrated();
  const authenticated = useAuthenticatedSession();
  const client = useQueryClient();

  const {
    trip,
    isLoading,
    members,
    currentUser,
    isMember: hasMembership,
    formQuery,
    formReady,
    optionsPreparation,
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
  const headerPending = !mounted || isLoading;
  const reserveMemberSpace = headerPending && authenticated;
  const controls = useBottomControls();
  const atBottom = mounted && !desktop && (isMember || reserveMemberSpace) && controls.bottom;
  // A card can supply its own name while opening this exact trip. Never
  // grant access, display a balance or populate the shell from the list.
  const openingName =
    mounted && reserveMemberSpace
      ? client
          .getQueryData<TripWithMembers[]>(tripKeys.list)
          ?.find((card) => card.hash_code === tripId || card.id === tripId)?.name
      : undefined;
  const title = mounted && trip ? trip.name : openingName;
  const { navigate, pendingHref } = useTripTabNavigation(tripId, pathname, isMember);
  // Link can still report a transition on a repeat click or after the page
  // has arrived. Only the new destination may announce that it is opening.
  function pendingIndicator(href: string, label: string, current: boolean) {
    if (current || (pendingHref && pendingHref !== href)) return null;
    return <PendingLink preparing={pendingHref === href} label={label} />;
  }
  const personal = usePersonalBudget(
    isMember && !shellQuery.isError ? trip : undefined,
    shellQuery.dataUpdatedAt
  );
  const estimate = personal?.display;

  // A single destination per URL. Shared readers do not get member-only links.
  const notes = ROUTES.TRIP_NOTES(tripId);
  const memberCount = trip?.member_count ?? members?.length ?? 0;
  const membersLabel = tTrip('tabs.members', { count: memberCount });
  const tabs = [
    { href: ROUTES.TRIP_DETAIL(tripId), label: tTrip('tabs.itinerary') },
    { href: ROUTES.TRIP_CHECKLISTS(tripId), label: tTrip('tabs.checklists') },
    { href: ROUTES.TRIP_EXPENSES(tripId), label: tTrip('tabs.expenses') },
    { href: ROUTES.TRIP_STATS(tripId), label: tTrip('tabs.spendingAnalysis') },
    ...(isMember || reserveMemberSpace
      ? [{ href: ROUTES.TRIP_ALBUM(tripId), label: tTrip('tabs.album'), placeholder: !isMember }]
      : []),
    { href: ROUTES.TRIP_SETTLEMENT(tripId), label: tTrip('tabs.settlement') },
  ];

  // 「更多」頁（活動紀錄／行程設定）不在分頁列上，返回鍵先回行程空間；
  // 分頁本身互為同層，返回鍵離開空間回行程列表。
  const onMorePage =
    pathname.startsWith(ROUTES.TRIP_ACTIVITY(tripId)) ||
    pathname.startsWith(ROUTES.TRIP_SETTINGS(tripId));
  const backTarget = onMorePage ? ROUTES.TRIP_DETAIL(tripId) : ROUTES.TRIPS;
  const [isCompact, setIsCompact] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const compactAt = useRef(64);
  // Size the summary for the visible pane before the route commits.
  const visiblePath = pendingHref ?? pathname;
  const visiblePane = tripPaneForPath(tripId, visiblePath);
  // Even the reduced-motion duration can hold the old width for the first frame.
  const summaryColumn = cn(
    visiblePane ? tripColumns[visiblePane] : 'container mx-auto max-w-6xl px-4',
    'transition-none'
  );
  // Two 20px lines plus vertical padding fit without shifting the first row of content.
  const summaryRow = cn(
    summaryColumn,
    'flex min-h-12 w-full items-center justify-between gap-x-3 py-1'
  );
  const isFinancialContext =
    visiblePane === 'expenses' || visiblePane === 'settlement' || visiblePane === 'stats';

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
  // A pending tab may add or remove the summary. Measure it before paint,
  // with ResizeObserver covering subsequent changes within the same pane.
  useLayoutEffect(() => {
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
    // Switching between a fixed and scrolling header can itself resize the
    // observed summary. Let the browser finish its resize pass before writing.
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        measure();
      });
    });
    measure();
    observer.observe(header);
    window.addEventListener('resize', measure);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [visiblePath]);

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
  // Public shells omit the aggregate and use zero even for a non-empty trip.
  const expenseCount = isMember && !shellQuery.isError ? trip?.expense_count : undefined;
  // Even empty reports list group members and any planned days. Use only the
  // current shell and itinerary cache, without starting another read.
  const statsLayout = useMemo<TripSpaceActions['statsLayout']>(() => {
    if (!trip?.member_count || expenseCount === undefined) return;
    const dayRows = Math.min(itineraryDays.length, 4);
    const memberRows = trip.member_count > 1 ? Math.min(trip.member_count, 4) : 0;
    if (expenseCount === 0) {
      return {
        kind: 'empty',
        dayRows,
        memberRows,
        hasDates: !!trip.start_date && !!trip.end_date,
      };
    }
    // Group reports always expand the payment chart, even for one payment date.
    if (memberRows > 0) return { kind: 'group', dayRows, memberRows };
    // One expense means one payment date, even on a longer trip. A single
    // itinerary day can fold into the summary, but multiple days never do.
    if (expenseCount === 1) {
      return {
        kind: 'single',
        dayRows: dayRows > 1 ? dayRows : 0,
        multiDay: !!trip.start_date && !!trip.end_date && trip.start_date < trip.end_date,
      };
    }
    // The summary cannot tell whether multiple expenses share a payment date.
    if (expenseCount > 1) return { kind: 'soloMultiple' };
  }, [expenseCount, trip, itineraryDays.length]);
  const contextValue = useMemo(
    () => ({
      openBudget,
      expenseCount,
      statsLayout,
      memberId: isMember ? currentUser?.id : undefined,
      openAddExpense: (prefill?: AddExpensePrefill) => {
        const focused = document.activeElement;
        expenseTrigger.current =
          focused instanceof HTMLElement && rootRef.current?.contains(focused) ? focused : null;
        openAddExpense(prefill);
      },
    }),
    [openAddExpense, openBudget, currentUser?.id, isMember, expenseCount, statsLayout]
  );

  // PWA「記支出」捷徑（/quick-add → /trips/[id]?add=expense）：成員身分確認後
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
  // On solo Analysis the headline already includes the share. Budget
  // progress and a second currency still have their own meaning.
  const hideRepeatedShare = visiblePane === 'stats' && memberCount === 1 && estimate?.spent == null;
  const showBudgetSummary =
    !hideRepeatedShare || total !== null || !!trip?.budget?.categories?.length;
  const overBudget = total !== null && totalSpent > total;
  const percent = total !== null && total > 0 ? Math.min((totalSpent / total) * 100, 100) : 0;

  if (mounted && shellQuery.error instanceof TripNotFoundError) {
    return (
      <section className="mx-auto flex max-w-md flex-col items-center gap-5 px-5 py-16 text-center">
        <div role="alert" className="space-y-2">
          <h1 className="text-xl font-semibold">{tTrips('detail.unavailable')}</h1>
          <p className="text-sm text-muted-foreground">{tTrips('detail.unavailableHint')}</p>
        </div>
        <Button asChild className="min-h-12 h-auto whitespace-normal">
          <Link href={ROUTES.TRIPS}>
            <ArrowLeft aria-hidden className="size-4" />
            {tTrips('detail.backToTrips')}
          </Link>
        </Button>
      </section>
    );
  }

  const moreMenu = (inbox?: InboxLauncher) => (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={inbox?.triggerRef}
          variant="ghost"
          size="icon"
          className="relative size-11 shrink-0"
          aria-label={inbox?.unread ? tTrip('more') + ' · ' + inbox.label : tTrip('more')}
        >
          <MoreHorizontal className="size-5" />
          {!!inbox?.unread && (
            <span
              aria-hidden
              className="absolute right-1.5 top-2 size-2 rounded-full bg-destructive-text ring-2 ring-background"
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side={atBottom ? 'top' : 'bottom'}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto [overflow-wrap:anywhere]"
        onCloseAutoFocus={(event) => {
          if (inbox?.open) event.preventDefault();
        }}
      >
        {mounted && trip && (
          <>
            <DropdownMenuLabel>
              {trip.name} <span className="text-muted-foreground">{trip.ledger?.baseCurrency}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        {inbox && (
          <DropdownMenuItem onSelect={inbox.show}>
            <Bell aria-hidden />
            {inbox.label}
          </DropdownMenuItem>
        )}
        {isMember && (
          <DropdownMenuItem onSelect={() => budgetDialog.openDialog()}>
            <Wallet aria-hidden />
            {tBudget('title')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => router.push(ROUTES.TRIP_ACTIVITY(tripId))}>
          <History aria-hidden />
          {tTrip('viewActivity')}
        </DropdownMenuItem>
        {isMember && (
          <DropdownMenuItem onSelect={() => router.push(ROUTES.TRIP_SETTINGS(tripId))}>
            <Settings aria-hidden />
            {tTrip('settings')}
          </DropdownMenuItem>
        )}
        {isMember && !desktop && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={controls.toggle}>
              {atBottom ? <ArrowUpToLine aria-hidden /> : <ArrowDownToLine aria-hidden />}
              {tTrip(atBottom ? 'moveControlsUp' : 'moveControlsDown')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <TripLedgerProvider value={trip?.ledger?.baseCurrency ?? null}>
      <TripSpaceProvider value={contextValue} personal={personal}>
        <div
          ref={rootRef}
          data-bottom-controls={atBottom || undefined}
          className="trip-space flex min-h-full flex-col"
        >
          {/* 空間頁首 + 分頁列 + 摘要條：sticky（行動端置頂；桌機貼在 AppShell 頂列下方） */}
          <div
            ref={stickyHeaderRef}
            aria-busy={headerPending}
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

                {title || !headerPending ? (
                  <h1 title={title} className="min-w-0 flex-1 truncate text-base font-semibold">
                    {title ?? tTrips('detail.tripInfo')}{' '}
                    <span className="hidden text-xs font-normal text-muted-foreground md:inline">
                      {trip?.ledger?.baseCurrency}
                    </span>
                  </h1>
                ) : (
                  <div className="min-w-0 flex-1">
                    <Skeleton className="h-5 w-32 max-w-full" />
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-[4px]">
                  {reserveMemberSpace && (
                    <>
                      <div
                        aria-hidden
                        className="trip-members-placeholder grid min-h-11 min-w-12 place-items-center"
                      >
                        <Skeleton className="size-6 rounded-full" />
                      </div>
                      <div
                        aria-hidden
                        className="trip-notes-placeholder flex min-h-11 min-w-11 items-center justify-center gap-1 px-1 text-sm font-medium text-muted-foreground"
                      >
                        <NotebookPen className="size-5 shrink-0" />
                        <span>{tTrip('tabs.notes')}</span>
                      </div>
                    </>
                  )}
                  {isMember && (
                    <Link
                      href={ROUTES.TRIP_MEMBERS(tripId)}
                      prefetch={false}
                      onNavigate={(event) => {
                        // A fragment-only navigation does not remount the settings page.
                        if (pathname !== ROUTES.TRIP_SETTINGS(tripId)) return;
                        if (window.location.hash === '#members') event.preventDefault();
                        focusTripMembers();
                      }}
                      aria-label={membersLabel}
                      title={membersLabel}
                      className="trip-members-link inline-flex min-h-11 min-w-12 items-center justify-center gap-1 rounded-full px-1 text-sm font-medium tabular-nums hover:bg-muted"
                    >
                      <UsersRound aria-hidden className="size-5 shrink-0" />
                      <span>{memberCount}</span>
                    </Link>
                  )}
                  {isMember && (
                    <Link
                      href={notes}
                      onNavigate={(event) => navigate(event, notes)}
                      title={tTrip('tabs.notes')}
                      aria-label={tTrip('tabs.notes')}
                      aria-current={pathname === notes ? 'page' : undefined}
                      className="trip-notes-link relative inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-1 text-sm font-medium text-[var(--ticket)] transition-none hover:bg-muted aria-[current=page]:bg-primary/10"
                    >
                      <NotebookPen aria-hidden className="size-5 shrink-0" />
                      <span>{tTrip('tabs.notes')}</span>
                      {pendingIndicator(notes, tTrip('tabs.notes'), pathname === notes)}
                    </Link>
                  )}
                  {isMember && !desktop ? <NotificationBell renderMenu={moreMenu} /> : moreMenu()}
                </div>
              </div>

              {/* 放大字級後仍能直接看見所在分頁 */}
              <nav
                aria-label={tTrip('tabs.label')}
                className="trip-main-tabs -mb-px flex flex-wrap"
              >
                {tabs.map((tab) => {
                  if ('placeholder' in tab && tab.placeholder) {
                    return (
                      <span
                        key={tab.href}
                        aria-hidden
                        className={cn(tabClass, 'border-transparent text-muted-foreground')}
                      >
                        {tab.label}
                      </span>
                    );
                  }
                  const active =
                    pathname === tab.href ||
                    (tab.href !== ROUTES.TRIP_DETAIL(tripId) &&
                      pathname.startsWith(tab.href + '/'));
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      onNavigate={(event) => navigate(event, tab.href)}
                      aria-label={tab.label}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        tabClass,
                        active
                          ? 'border-primary text-foreground'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {tab.label}
                      {pendingIndicator(tab.href, tab.label, active)}
                    </Link>
                  );
                })}
              </nav>
            </div>

            {/* 個人資訊不出現在公開分享：只有正式成員看到自己的分攤支出與預算。 */}
            {reserveMemberSpace && (
              <div
                aria-hidden
                className={cn(
                  'trip-summary-placeholder border-t bg-muted/40',
                  isCompact && !isFinancialContext && 'hidden md:block'
                )}
              >
                <div className={summaryRow}>
                  <Skeleton className="h-5 w-36 min-w-0 bg-muted-foreground/15" />
                  <Skeleton className="h-5 w-28 min-w-0 bg-muted-foreground/15" />
                </div>
              </div>
            )}
            {isMember && showBudgetSummary && (
              <div
                ref={summaryRef}
                className={cn(
                  'trip-summary relative border-t bg-muted/40',
                  isCompact && !isFinancialContext && 'hidden md:block'
                )}
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => openBudget?.()}
                  className={cn(
                    summaryRow,
                    'flex-wrap text-left text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [overflow-wrap:anywhere]'
                  )}
                >
                  {/* 口徑：每筆支出分攤給本人的金額，不含代墊他人的部分（見結算頁）。 */}
                  {!hideRepeatedShare && (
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
                  )}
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
                    className={cn(summaryColumn, 'pointer-events-none absolute inset-x-0 bottom-0')}
                  >
                    <div
                      role="progressbar"
                      aria-label={tBudget('title')}
                      aria-valuemin={0}
                      aria-valuemax={total}
                      aria-valuenow={Math.min(totalSpent, total)}
                      className="h-1 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className={cn('h-full', overBudget ? 'bg-destructive-text' : 'bg-primary')}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="trip-tab-progress relative">
              <TripRefreshIndicator tripId={tripId} />
            </div>
          </div>

          <div className="relative flex-1">
            <NavigationPreview
              tripTab
              preview={
                pendingHref && tripTabSkeleton(tripId, pendingHref, { statsLayout, expenseCount })
              }
            >
              <QueryFeedbackGroup>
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
                {/* The shell and the itinerary can fail on the same cold read.
                  Offer a single retry, keeping cached pages visible on refresh. */}
                {(!mounted || !shellQuery.isError || !!trip || shellQuery.isPaused) && children}
              </QueryFeedbackGroup>
            </NavigationPreview>
          </div>

          {/* 空間層級 Dialogs：新增支出（旅行內 CTA／工具列共用）、預算 */}
          {addExpenseDialog.open &&
            (isMember && trip ? (
              <ExpenseFormSheet
                mode="add"
                personalBudget={
                  trip ? { total: trip.budget?.total ?? null, spent: trip.total_spent } : undefined
                }
                tripId={tripId}
                open
                preparation={formReady ? undefined : formQuery}
                optionsPreparation={optionsPreparation}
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
            ) : (
              <QueryReadDialog query={formQuery} onClose={closeAddExpense} />
            ))}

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
