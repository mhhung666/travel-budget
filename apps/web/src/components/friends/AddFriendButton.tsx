'use client';

import { Clock, Loader2, UserCheck, UserPlus } from 'lucide-react';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { QueryStatus } from '@/components/common/QueryStatus';
import { Button } from '@/components/ui/button';
import { useFriends, useFriendMutations } from '@/hooks/queries';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import type { FriendshipStatus } from '@/types';
import { useFriendFeedback } from './friendFeedback';

interface Props {
  targetUserId: string;
  code?: string;
  member?: boolean;
  onPending?: () => void;
}

/** One relationship source for the roster, exact search and an opened link. */
export function AddFriendButton({ targetUserId, code, member, onPending }: Props) {
  const { t, toast, onError } = useFriendFeedback();
  const account = useExpectedAccount();
  const online = useOnlineStatus();
  const query = useFriends(true, !!code);
  const { send, accept } = useFriendMutations(code);
  if (targetUserId === account)
    return <span className="text-sm text-muted-foreground">{t('self')}</span>;
  const data = query.data;
  if (query.isError || !data) return <QueryStatus query={query} />;
  const relation = [...data.friends, ...data.incoming, ...data.outgoing].find(
    (entry) => entry.user.id === targetUserId
  );
  const friend = relation?.status === 'accepted';
  if (friend || relation?.requested_by_me) {
    const Icon = friend ? UserCheck : Clock;
    return (
      <span className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
        <Icon aria-hidden className="size-4 shrink-0" />
        {t(friend ? 'alreadyFriends' : 'requestPending')}
      </span>
    );
  }

  const done = ({ status }: { status: FriendshipStatus }) => {
    if (status === 'pending' && onPending) return onPending();
    toast({
      title: status === 'accepted' ? t('accepted') : t('requestSent'),
      ...(member && { description: t('alreadyMember') }),
    });
  };
  const busy = send.isPending || accept.isPending;
  const Icon = busy ? Loader2 : relation ? UserCheck : UserPlus;
  return (
    <Button
      type="button"
      variant={member ? 'outline' : 'default'}
      disabled={!online || busy}
      className="h-auto max-w-full whitespace-normal"
      onClick={(event) => {
        event.stopPropagation();
        if (relation) accept.mutate(relation.id, { onSuccess: done, onError });
        else send.mutate(targetUserId, { onSuccess: done, onError });
      }}
    >
      <Icon aria-hidden className={busy ? 'animate-spin' : undefined} />
      {t(relation ? 'acceptRequest' : member ? 'addFriend' : 'send')}
    </Button>
  );
}
