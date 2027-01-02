'use client';

import { type ReactNode, useId, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { useFriendLookup } from '@/hooks/queries/useFriends';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { FriendProfile } from '@/types';
import { ActionQueryError } from '@/lib/actionQuery';
import { AddFriendButton } from './AddFriendButton';
import { FriendIdentity } from './FriendIdentity';
import { useFriendFeedback } from './friendFeedback';

export function FriendSearch({
  afterRequest,
  memberIds,
}: {
  afterRequest?: (profile: FriendProfile) => ReactNode;
  memberIds?: string[];
}) {
  const id = useId();
  const online = useOnlineStatus();
  const { t, explain } = useFriendFeedback();
  const [value, setValue] = useState('');
  const [sent, setSent] = useState<string>();
  const lookup = useFriendLookup();
  const profile = lookup.data;
  const member = profile && memberIds?.includes(profile.id);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t('searchLabel')}</Label>
      <form
        role="search"
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (online && value.trim() && !lookup.isPending) lookup.mutate({ username: value });
        }}
      >
        <Input
          id={id}
          value={value}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={201}
          dir="ltr"
          placeholder={t('placeholder')}
          enterKeyHint="search"
          className="h-11 min-w-0 flex-[1_1_8rem] bg-background text-base"
          onChange={(event) => {
            setValue(event.target.value);
            lookup.reset();
            setSent(undefined);
          }}
        />
        <Button
          type="submit"
          disabled={!online || !value.trim() || lookup.isPending}
          className="h-auto whitespace-normal"
        >
          {lookup.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Search aria-hidden />
          )}
          {t('search')}
        </Button>
      </form>
      <div aria-live="polite" aria-atomic className="empty:sr-only">
        {lookup.isError && (
          <p className="text-sm text-destructive-text">
            {lookup.error instanceof ActionQueryError && lookup.error.code === 'NOT_FOUND'
              ? t('noMatch')
              : explain(lookup.error)}
          </p>
        )}
        {profile && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3">
            <FriendIdentity user={profile}>
              {member && <p className="text-sm text-muted-foreground">{t('alreadyMember')}</p>}
            </FriendIdentity>
            <AddFriendButton
              key={profile.id}
              targetUserId={profile.id}
              member={member}
              onPending={!member && afterRequest ? () => setSent(profile.id) : undefined}
            />
          </div>
        )}
      </div>
      {profile && !member && sent === profile.id && afterRequest?.(profile)}
    </div>
  );
}
