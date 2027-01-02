'use client';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Users } from 'lucide-react';

import { FriendSearch } from '@/components/friends/FriendSearch';
import { FriendGlossary } from '@/components/friends/FriendGlossary';
import { ShareCode } from '@/components/trips/ShareCode';
import { useFriends } from '@/hooks/queries';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Skeleton } from '@/components/ui/skeleton';

interface AddFriendsToTripDialogProps {
  open: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  /** 已在旅程中的成員 id，用來過濾掉已是成員的好友 */
  existingMemberIds: string[];
  tripHashCode: string;
  inviteBy?: string;
  onSubmit: (friendIds: string[]) => Promise<void>;
}

export default function AddFriendsToTripDialog(props: AddFriendsToTripDialogProps) {
  return props.open ? <Picker {...props} /> : null;
}

function InviteNext({
  name,
  hashCode,
  inviteBy,
}: {
  name: string;
  hashCode: string;
  inviteBy?: string;
}) {
  const t = useTranslations('friends');
  const [share, setShare] = useState(false);
  const nextStep = useRef<HTMLDivElement>(null);
  useEffect(() => {
    nextStep.current?.scrollIntoView?.({ block: 'nearest' });
  }, [share]);
  return (
    <div ref={nextStep} className="space-y-2 scroll-my-4 rounded-lg bg-primary/5 p-3">
      <p className="text-sm" role="status">
        {t('tripFollowUp', { name })}
      </p>
      <Button
        type="button"
        className="h-auto w-full whitespace-normal"
        aria-expanded={share}
        onClick={() => setShare(!share)}
      >
        {t('inviteToTrip')}
      </Button>
      {share && <ShareCode hashCode={hashCode} inviteBy={inviteBy} />}
    </div>
  );
}

function Picker({
  open,
  onClose,
  onCloseAutoFocus,
  existingMemberIds,
  tripHashCode,
  inviteBy,
  onSubmit,
}: AddFriendsToTripDialogProps) {
  const tFriends = useTranslations('friends');
  const t = useTranslations('member');
  const tCommon = useTranslations('common');
  const query = useFriends(open, true);
  const { data, isLoading } = query;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 尚未在旅程中的好友（可挑選對象）
  const candidates = useMemo(() => {
    const memberSet = new Set(existingMemberIds);
    return (data?.friends ?? []).filter((f) => !memberSet.has(f.user.id));
  }, [data, existingMemberIds]);

  // A concurrent acceptance, removal or direct addition can change the choices while open.
  const chosen = candidates.filter(({ user }) => selected.has(user.id)).map(({ user }) => user.id);
  const disabled = isSubmitting || query.isError || query.isPaused || chosen.length === 0;

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (disabled) return;
    setIsSubmitting(true);
    try {
      await onSubmit(chosen);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && onClose()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="w-[calc(100%-1.5rem)] max-h-[90dvh] overflow-y-auto rounded-2xl p-4 sm:max-w-lg sm:p-6 [overflow-wrap:anywhere]"
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{t('addFriends')}</DialogTitle>
          <DialogDescription className="leading-relaxed">{tFriends('rules')}</DialogDescription>
        </DialogHeader>

        <div className="min-w-0">
          {query.data !== undefined && <QueryStatus query={query} />}
          {query.data === undefined && !isLoading ? (
            <QueryStatus query={query} />
          ) : isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : candidates.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-2 text-center text-muted-foreground">
              <Users aria-hidden className="h-6 w-6" />
              <p className="text-sm">{t('noFriendsToAdd')}</p>
            </div>
          ) : (
            <div className="max-h-[min(18rem,30dvh)] overflow-y-auto">
              <div className="space-y-2 pr-3">
                {candidates.map((f) => (
                  <label
                    key={f.user.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 transition-colors hover:bg-accent"
                  >
                    <Checkbox
                      disabled={isSubmitting}
                      checked={selected.has(f.user.id)}
                      onCheckedChange={() => toggle(f.user.id)}
                    />
                    <Avatar aria-hidden className="h-9 w-9">
                      <AvatarImage src={f.user.avatar_url ?? ''} alt={f.user.display_name} />
                      <AvatarFallback className="bg-primary font-medium text-primary-foreground">
                        {f.user.display_name.charAt(0).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{f.user.display_name}</p>
                      <p className="truncate text-xs text-muted-foreground">@{f.user.username}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <section className="min-w-0 space-y-3 border-t pt-4">
          <h3 className="font-semibold">{tFriends('searchInTrip')}</h3>
          <FriendSearch
            memberIds={existingMemberIds}
            afterRequest={(user) =>
              data?.outgoing.some((item) => item.user.id === user.id) && (
                <InviteNext name={user.display_name} hashCode={tripHashCode} inviteBy={inviteBy} />
              )
            }
          />
        </section>

        {/* Keep the first available checkbox or search input first in the tab order. */}
        <FriendGlossary />

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          {candidates.length > 0 && (
            <Button type="button" onClick={handleSubmit} disabled={disabled}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {chosen.length > 0 ? t('addSelectedCount', { count: chosen.length }) : tCommon('add')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
