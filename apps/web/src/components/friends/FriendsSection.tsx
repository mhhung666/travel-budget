'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, Check, Clock, MapPin, Send, UserMinus, UserPlus, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ROUTES } from '@/constants/routes';
import { FRIEND_REMINDER_INTERVAL } from '@/constants/friends';
import type { FriendItem } from '@/types';
import { useFriends, useFriendMutations } from '@/hooks/queries';
import { useBlockedFriends, useSharedFriendTrips } from '@/hooks/queries/useFriends';
import { useDialog } from '@/hooks/useDialog';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { QueryStatus } from '@/components/common/QueryStatus';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FriendGlossary } from './FriendGlossary';
import { FriendIdentity } from './FriendIdentity';
import { FriendLinkControls } from './FriendLinkControls';
import { FriendSearch } from './FriendSearch';
import { useFriendFeedback } from './friendFeedback';

function Group({
  title,
  count,
  children,
  highlight,
}: {
  title: string;
  count: number;
  children: ReactNode;
  highlight?: boolean;
}) {
  return (
    <section
      aria-label={title}
      {...(highlight && { id: 'incoming', tabIndex: -1, className: 'scroll-mt-24' })}
    >
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold">
        {title}
        <Badge
          variant={highlight && count ? 'default' : 'secondary'}
          className="min-w-6 justify-center px-2"
        >
          {count}
        </Badge>
      </h2>
      <Card className="divide-y px-4 shadow-sm">{children}</Card>
    </section>
  );
}

const rowClass = 'flex min-w-0 flex-wrap items-center gap-3 py-3';
const actionClass = 'h-auto max-w-full whitespace-normal px-3';
const emptyClass = 'py-4 text-sm text-muted-foreground';

function Outgoing({
  item,
  disabled,
  onWithdraw,
}: {
  item: FriendItem;
  disabled: boolean;
  onWithdraw: () => void;
}) {
  const { t, formatDate, toast, onError } = useFriendFeedback();
  const { resend } = useFriendMutations();
  const after = Date.parse(item.last_sent_at ?? item.created_at) + FRIEND_REMINDER_INTERVAL;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (now >= after) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, after - Date.now()));
    return () => clearTimeout(timer);
  }, [after, now]);
  return (
    <div className={rowClass}>
      <FriendIdentity user={item.user}>
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock aria-hidden className="size-3.5" />
            {t('requestPending')}
          </span>
          <time dateTime={item.created_at}>
            {t('sentOn', { date: formatDate(item.created_at) })}
          </time>
        </p>
        {item.last_sent_at && (
          <p className="text-xs text-muted-foreground">
            {t('resentOn', { date: formatDate(item.last_sent_at, true) })}
          </p>
        )}
      </FriendIdentity>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button
          className={actionClass}
          variant="outline"
          disabled={disabled || resend.isPending || now < after}
          aria-describedby={now < after ? 'remind-' + item.id : undefined}
          onClick={() =>
            resend.mutate(item.id, { onSuccess: () => toast({ title: t('resent') }), onError })
          }
        >
          <Send aria-hidden />
          {t('resend')}
        </Button>
        <Button
          className={actionClass}
          variant="ghost"
          disabled={disabled || resend.isPending}
          onClick={onWithdraw}
        >
          {t('cancel')}
        </Button>
      </div>
      {now < after && (
        <p
          id={'remind-' + item.id}
          className="basis-full text-xs leading-relaxed text-muted-foreground"
        >
          {t('resendAfter', { date: formatDate(after, true) })}
        </p>
      )}
    </div>
  );
}

function FriendRows({
  friends,
  showTrips,
  disabled,
  onRemove,
}: {
  friends: FriendItem[];
  showTrips: boolean;
  disabled: boolean;
  onRemove: (item: FriendItem) => void;
}) {
  const { t } = useFriendFeedback();
  const summaries = useSharedFriendTrips(showTrips, true);
  const shared = showTrips && !summaries.isError ? summaries.data : undefined;
  return friends.map((item) => {
    const summary = shared?.[item.user.id];
    return (
      <div key={item.id} className={rowClass}>
        <FriendIdentity user={item.user}>
          {summary && (
            <p className="mt-1 flex items-start gap-1 text-sm leading-relaxed text-muted-foreground">
              <MapPin aria-hidden className="mt-1 size-3.5 shrink-0 text-primary" />
              <span>
                {t('sharedCount', { count: summary.count })} ·{' '}
                {t(`shared.${summary.when}`, { name: summary.name })}
              </span>
            </p>
          )}
        </FriendIdentity>
        <Button
          disabled={disabled}
          variant="ghost"
          className={`${actionClass} text-muted-foreground hover:bg-destructive/10 hover:text-destructive-text`}
          aria-label={t('removeName', { name: item.user.display_name })}
          onClick={() => onRemove(item)}
        >
          <UserMinus aria-hidden />
          {t('remove')}
        </Button>
      </div>
    );
  });
}

function BlockedList() {
  const query = useBlockedFriends();
  const { unblock } = useFriendMutations();
  const { t, toast, onError } = useFriendFeedback();
  const online = useOnlineStatus();
  return (
    <div className="divide-y">
      <QueryStatus query={query} />
      {query.isLoading && <Skeleton className="h-14" />}
      {query.data?.length === 0 && <p className={emptyClass}>{t('noBlocked')}</p>}
      {query.data?.map((user) => (
        <div key={user.id} className={rowClass}>
          <FriendIdentity user={user} />
          <Button
            variant="outline"
            className={actionClass}
            disabled={unblock.isPending || !online}
            onClick={() =>
              unblock.mutate(user.id, {
                onSuccess: () => toast({ title: t('unblocked') }),
                onError,
              })
            }
          >
            {t('unblock')}
          </Button>
        </div>
      ))}
    </div>
  );
}

export function FriendsSection() {
  const { t, toast, onError } = useFriendFeedback();
  const query = useFriends(true, true);
  const online = useOnlineStatus();
  const { accept, decline, remove, block } = useFriendMutations();
  const dialog = useDialog<{ item: FriendItem; action: 'remove' | 'block' }>();
  const [showBlocked, setShowBlocked] = useState(false);
  const { data } = query;
  if (!data && !query.isLoading) return <QueryStatus query={query} />;
  if (!data)
    return (
      <div className="space-y-3">
        <Skeleton className="h-48" />
        <Skeleton className="h-24" />
      </div>
    );

  const { friends, incoming, outgoing } = data;
  const disabled =
    !online || accept.isPending || decline.isPending || remove.isPending || block.isPending;
  const cancel = (item: FriendItem) =>
    decline.mutate(item.id, {
      onSuccess: () => toast({ title: t(item.requested_by_me ? 'canceled' : 'declined') }),
      onError,
    });
  const blocking = dialog.data?.action === 'block';
  const name = dialog.data?.item.user.display_name ?? '';
  return (
    <div className="space-y-6 [overflow-wrap:anywhere]">
      <QueryStatus query={query} />
      <div className="space-y-1.5">
        <p className="text-base font-medium leading-relaxed">{t('value')}</p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t('rules')}{' '}
          <Link
            className="font-medium text-primary underline underline-offset-4"
            href={ROUTES.TERMS + '#friends'}
          >
            {t('learn')}
          </Link>
        </p>
      </div>

      <Card className="space-y-4 border-primary/20 p-4 pb-2 shadow-sm sm:p-5 sm:pb-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <UserPlus className="size-5 text-primary" aria-hidden />
            {t('addFriend')}
          </h2>
          {incoming.length > 0 && (
            <a
              href="#incoming"
              className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline underline-offset-4"
            >
              {t('pendingCount', { count: incoming.length })}
              <ArrowDown aria-hidden className="size-4 shrink-0" />
            </a>
          )}
        </div>
        {/* A confirmed block invalidates any open profile and in-flight search. */}
        <FriendSearch key={block.submittedAt} />
        <div className="border-t pt-4">
          <FriendLinkControls />
        </div>
      </Card>

      <Group title={t('incomingTitle')} count={incoming.length} highlight>
        {!incoming.length && <p className={emptyClass}>{t('noIncoming')}</p>}
        {incoming.map((item) => (
          <div key={item.id} className={rowClass}>
            <FriendIdentity user={item.user} />
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                disabled={disabled}
                className={actionClass}
                onClick={() =>
                  accept.mutate(item.id, {
                    onSuccess: () => toast({ title: t('accepted') }),
                    onError,
                  })
                }
              >
                <Check aria-hidden />
                {t('accept')}
              </Button>
              <Button
                disabled={disabled}
                className={actionClass}
                variant="outline"
                onClick={() => cancel(item)}
              >
                {t('decline')}
              </Button>
              <Button
                disabled={disabled}
                className={actionClass}
                variant="ghost"
                onClick={() => dialog.openDialog({ item, action: 'block' })}
              >
                {t('block')}
              </Button>
            </div>
          </div>
        ))}
      </Group>

      <Group title={t('listTitle')} count={friends.length}>
        {!friends.length && (
          <div className="flex items-center gap-3 py-5 text-sm text-muted-foreground">
            <Users aria-hidden className="size-6 shrink-0" />
            <p>{t('empty')}</p>
          </div>
        )}
        {friends.length > 0 && (
          <FriendRows
            friends={friends}
            showTrips={online && !query.isError}
            disabled={disabled}
            onRemove={(item) => dialog.openDialog({ item, action: 'remove' })}
          />
        )}
      </Group>

      {outgoing.length > 0 && (
        <Group title={t('outgoingTitle')} count={outgoing.length}>
          <p className="py-3 text-sm leading-relaxed text-muted-foreground">{t('pendingHint')}</p>
          {outgoing.map((item) => (
            <Outgoing
              key={item.id}
              item={item}
              disabled={disabled}
              onWithdraw={() => cancel(item)}
            />
          ))}
        </Group>
      )}

      <FriendGlossary />
      <details className="border-t text-sm" onToggle={(e) => setShowBlocked(e.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-muted-foreground">
          {t('blocks')}
        </summary>
        {showBlocked && <BlockedList />}
      </details>

      <ConfirmDialog
        open={dialog.open}
        severity="error"
        title={t(blocking ? 'block' : 'confirmRemove.title')}
        message={t(blocking ? 'blockHint' : 'confirmRemove.message', { name })}
        confirmText={t(blocking ? 'block' : 'remove')}
        cancelText={t('confirmRemove.cancel')}
        loading={remove.isPending || block.isPending}
        onConfirm={() => {
          if (!dialog.data || disabled) return;
          const id = dialog.data.item.id;
          const callbacks = {
            onSuccess: () => toast({ title: t(blocking ? 'blocked' : 'removed') }),
            onError,
            onSettled: dialog.closeDialog,
          };
          if (blocking) block.mutate(id, callbacks);
          else remove.mutate(id, callbacks);
        }}
        onCancel={dialog.closeDialog}
      />
    </div>
  );
}
