import type { ReactNode } from 'react';
import type { FriendProfile } from '@/types';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

export function FriendIdentity({ user, children }: { user: FriendProfile; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 basis-[11rem] items-center gap-3">
      <Avatar className="size-10 shrink-0">
        <AvatarImage src={user.avatar_url || undefined} alt="" />
        <AvatarFallback className="bg-primary/10 font-semibold text-foreground">
          {user.display_name.charAt(0).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
        <p className="font-medium" dir="auto">
          {user.display_name}
        </p>
        <p className="text-sm text-muted-foreground" dir="ltr">
          @{user.username}
        </p>
        {children}
      </div>
    </div>
  );
}
