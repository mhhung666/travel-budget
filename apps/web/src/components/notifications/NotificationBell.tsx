'use client';
import { ScrollEndHint } from '@/components/common/ScrollEndHint';
import { QueryStatus } from '@/components/common/QueryStatus';
import { ActionQueryError } from '@/lib/actionQuery';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

import { useRef, useState, type ReactNode, type Ref } from 'react';
import {
  Bell,
  CheckCheck,
  Coins,
  FileClock,
  Loader2,
  MessageSquare,
  Receipt,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ROUTES } from '@/constants/routes';
import {
  useUnreadNotificationCount,
  useNotificationList,
  useNotificationMutations,
  useNotificationPushSync,
} from '@/hooks/queries';
import type { InboxItem, InboxResult } from '@travel-budget/contracts';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/relativeTime';

const TYPE_ICON: Record<InboxItem['type'], typeof Bell> = {
  expense_added: Receipt,
  payment_recorded: Coins,
  member_joined: UserPlus,
  expense_comment_added: MessageSquare,
  friend_request: Users,
  friend_accepted: UserCheck,
};

function targetRoute(n: Exclude<InboxResult, { target: 'all' }>): string {
  if (n.target === 'friends') return ROUTES.SETTINGS_FRIENDS;
  if (n.target === 'settlement') return ROUTES.TRIP_SETTLEMENT(n.tripId);
  if (n.target === 'expenses') return ROUTES.TRIP_EXPENSES(n.tripId);
  return ROUTES.TRIP_DETAIL(n.tripId);
}

export interface InboxLauncher {
  label: string;
  unread: number;
  open: boolean;
  show: () => void;
  triggerRef: Ref<HTMLButtonElement>;
}

/**
 * 站內通知鈴鐺（#9 Phase 1）。未讀數以輪詢（見 useUnreadNotificationCount）維持
 * 概略即時，並由 Web Push 即時催更（useNotificationPushSync，#9 Phase 3）；清單在
 * 面板開啟時才載入。訊息文案在此依**收件者語系**即時組出，故後端只存結構化
 * 資料、不存預先算好的字串。
 */
export function NotificationBell({
  renderMenu,
}: { renderMenu?: (inbox: InboxLauncher) => ReactNode } = {}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const locale = useLocale();
  const t = useTranslations('notifications');
  const router = useRouter();

  const online = useOnlineStatus();
  const opening = useRef(0);
  const countQuery = useUnreadNotificationCount(!open);
  const query = useNotificationList(open && online);
  const { markRead, markAllRead } = useNotificationMutations();
  const busy = markRead.isPending || markAllRead.isPending;
  const failed = markRead.error || markAllRead.error;
  const changeOpen = (show: boolean) => {
    opening.current++;
    markRead.reset();
    markAllRead.reset();
    setOpen(show);
  };
  // Never render an old snapshot on reopen, offline or after a failed access check.
  const inbox =
    open && online && !query.isFetching && !query.isPaused && !query.isError
      ? query.data
      : undefined;
  const unreadCount =
    inbox?.unreadCount ?? (online && !countQuery.isError ? (countQuery.data ?? 0) : 0);
  // 收到 Web Push 時即時 invalidate 未讀數/清單（SW → client 訊息橋接）。
  useNotificationPushSync();

  const renderMessage = (n: InboxItem): string => {
    const actor = n.actorName || t('someone');
    switch (n.type) {
      case 'expense_added':
        return t('expenseAdded', { actor, description: n.description });
      case 'payment_recorded':
        return t('paymentRecorded', { actor });
      case 'member_joined':
        return t('memberJoined', { actor });
      case 'expense_comment_added':
        return t('expenseCommentAdded', { actor, description: n.description });
      case 'friend_request':
        return t('friendRequest', { actor });
      case 'friend_accepted':
        return t('friendAccepted', { actor });
      default:
        return actor;
    }
  };

  const handleClick = (n: InboxItem) => {
    markAllRead.reset();
    const current = opening.current;
    markRead.mutate(n.id, {
      onSuccess: (result) => {
        if (current !== opening.current || result.target === 'all' || !navigator.onLine) return;
        changeOpen(false);
        router.push(targetRoute(result));
      },
    });
  };

  const label = unreadCount ? t('withCount', { count: unreadCount }) : t('title');
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      {renderMenu ? (
        <PopoverAnchor asChild>
          <span className="inline-flex">
            {renderMenu({
              label,
              unread: unreadCount,
              open,
              show: () => changeOpen(true),
              triggerRef,
            })}
          </span>
        </PopoverAnchor>
      ) : (
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative size-11 text-foreground"
            aria-label={label}
          >
            {countQuery.isError && <span aria-label={t('title')}>!</span>}
            <Bell className="h-[1.2rem] w-[1.2rem]" />
            {unreadCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium leading-none text-destructive-foreground">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </Button>
        </PopoverTrigger>
      )}
      <PopoverContent
        align="end"
        aria-label={t('title')}
        onCloseAutoFocus={(event) => {
          // The mobile menu item unmounts before the inbox closes.
          if (renderMenu && document.activeElement === document.body) {
            event.preventDefault();
            triggerRef.current?.focus({ preventScroll: true });
          }
        }}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto p-0"
      >
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <span className="text-sm font-semibold">{t('title')}</span>
          {inbox && inbox.unreadCount > 0 && inbox.items.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto min-h-11 gap-1 whitespace-normal px-2 py-1 text-sm text-muted-foreground"
              onClick={() => {
                markRead.reset();
                markAllRead.mutate(inbox.items[0].id);
              }}
              disabled={busy}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {t('markAllRead')}
            </Button>
          )}
        </div>

        {online && (
          <Button
            type="button"
            variant="ghost"
            className="h-auto min-h-11 shrink-0 justify-start gap-2 whitespace-normal rounded-none border-b px-4 py-2 text-left text-primary"
            onClick={() => {
              changeOpen(false);
              router.push(ROUTES.SETTINGS_ASSISTANTS + '#pending-reviews');
            }}
          >
            <FileClock aria-hidden className="size-4 shrink-0" />
            {t('assistantDrafts')}
          </Button>
        )}
        {failed && (
          <p role="alert" className="px-4 py-2 text-sm text-destructive">
            {t(
              failed instanceof ActionQueryError && failed.code === 'NOT_FOUND'
                ? 'unavailable'
                : 'updateFailed'
            )}
          </p>
        )}
        <div
          className="min-h-0 max-h-[min(24rem,65dvh)] overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
          aria-busy={busy || query.isFetching}
        >
          {busy || (online && query.isFetching) ? (
            <div
              role="status"
              className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground"
            >
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              {t('loading')}
            </div>
          ) : !inbox ? (
            <QueryStatus query={{ ...query, data: undefined }} />
          ) : inbox.items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="divide-y">
              {inbox.items.map((n) => {
                const Icon = TYPE_ICON[n.type] ?? Bell;
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => handleClick(n)}
                      className={cn(
                        'flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-accent',
                        !n.read && 'bg-accent/40'
                      )}
                    >
                      <span className="mt-0.5 shrink-0 text-muted-foreground">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-snug [overflow-wrap:anywhere]">
                          {!n.read && <span className="sr-only">{t('unread')} </span>}
                          {renderMessage(n)}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {n.tripId && n.tripName
                            ? `${n.tripName} · ${formatRelativeTime(n.createdAt, locale)}`
                            : formatRelativeTime(n.createdAt, locale)}
                        </span>
                      </span>
                      {!n.read && (
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {inbox && inbox.items.length > 0 && !busy && <ScrollEndHint />}
        </div>
      </PopoverContent>
    </Popover>
  );
}
