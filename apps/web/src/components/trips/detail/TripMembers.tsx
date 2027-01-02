'use client';

import { ShareCode } from '../ShareCode';
import { type Ref, useEffect, useId, useState } from 'react';
import { ChevronDown, UserPlus, Users, Shield, UserMinus, ShieldCheck, Link } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Member, User } from '@/types';
import { memberChoices } from '@/lib/memberNames';
import { focusTripMembers } from '../space/memberAnchor';

import { AddFriendButton } from '@/components/friends';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

interface TripMembersProps {
  tripHashCode: string;
  inviteButtonRef?: Ref<HTMLButtonElement>;
  inviteBy?: string;
  members: Member[];
  currentUser: User | null;
  isCurrentUserAdmin: boolean;
  onAddVirtualMember: () => void;
  onAddFriends?: () => void;
  onRemoveMember: (member: Member) => void;
  onToggleAdmin: (member: Member) => void;
  onCopyInviteLink: (member: Member) => void;
  onVirtualMemberClick?: (member: Member) => void;
}

export default function TripMembers({
  tripHashCode,
  inviteButtonRef,
  inviteBy,
  members,
  currentUser,
  isCurrentUserAdmin,
  onAddVirtualMember,
  onAddFriends,
  onRemoveMember,
  onToggleAdmin,
  onCopyInviteLink,
  onVirtualMemberClick,
}: TripMembersProps) {
  const tMember = useTranslations('member');
  const [invite, setInvite] = useState(false);
  const [share, setShare] = useState(false);
  const actionsId = useId();
  const openMemberDialog = (open: () => void) => {
    setInvite(false);
    setShare(false);
    open();
  };

  // A cold settings page may still be a skeleton when the router handles the
  // fragment. Only act on arrival, never on subsequent member list refreshes.
  useEffect(() => {
    if (window.location.hash !== '#members') return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.matches('a[href$="#members"]')) return;
    focusTripMembers();
  }, []);

  const choices = memberChoices(members);
  const actionStyle =
    'h-auto min-h-11 min-w-0 justify-start gap-2 whitespace-normal px-3 text-left [overflow-wrap:anywhere]';

  return (
    <Card>
      <CardHeader className="p-4 sm:p-6 pb-2 sm:pb-4">
        <div className="flex items-center gap-2">
          <h3
            tabIndex={-1}
            className="rounded-sm text-lg font-semibold tracking-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            {tMember('title')}
          </h3>
          <Badge variant="secondary" className="px-2 py-0.5 min-w-[1.5rem] justify-center">
            {members.length}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="pt-0 p-4 sm:p-6">
        {currentUser && (
          <>
            <Button
              ref={inviteButtonRef}
              type="button"
              className="mb-3 h-auto min-h-11 w-full gap-2 whitespace-normal"
              aria-expanded={invite}
              aria-controls={invite ? actionsId : undefined}
              onClick={() => {
                setInvite(!invite);
                setShare(false);
              }}
            >
              <UserPlus aria-hidden className="size-4" />
              {tMember('invite')}
              <ChevronDown aria-hidden className={invite ? 'rotate-180' : undefined} />
            </Button>
            {invite && (
              <div id={actionsId} className="mb-4 space-y-3">
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
                  {onAddFriends && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => openMemberDialog(onAddFriends)}
                      className={actionStyle}
                    >
                      <Users aria-hidden className="size-4 shrink-0" />
                      {tMember('addFriends')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant={share ? 'secondary' : 'outline'}
                    className={actionStyle}
                    aria-expanded={share}
                    onClick={() => setShare(!share)}
                  >
                    <Link aria-hidden className="size-4 shrink-0" />
                    {tMember('inviteByLink')}
                  </Button>
                  {isCurrentUserAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => openMemberDialog(onAddVirtualMember)}
                      className={actionStyle}
                    >
                      <UserPlus aria-hidden className="size-4 shrink-0" />
                      {tMember('addVirtualMember')}
                    </Button>
                  )}
                </div>
                {share && <ShareCode hashCode={tripHashCode} inviteBy={inviteBy} />}
              </div>
            )}
          </>
        )}

        <div className="space-y-3">
          {members.map((member, index) => {
            const isClickableVirtual = !currentUser && member.is_virtual && onVirtualMemberClick;
            return (
              <div
                key={member.id}
                onClick={isClickableVirtual ? () => onVirtualMemberClick(member) : undefined}
                className={cn(
                  'flex flex-wrap items-center gap-3 rounded-lg border p-3 transition-all [overflow-wrap:anywhere]',
                  member.is_virtual ? 'bg-muted/50 border-dashed' : 'bg-card border-border',
                  isClickableVirtual ? 'cursor-pointer hover:border-primary hover:bg-muted' : ''
                )}
              >
                <Avatar className={cn('h-10 w-10', member.is_virtual ? 'bg-muted' : 'bg-primary')}>
                  <AvatarImage src={member.avatar_url || ''} alt={member.display_name} />
                  <AvatarFallback
                    className={cn(
                      'font-medium',
                      member.is_virtual
                        ? 'bg-muted-foreground text-background'
                        : 'bg-primary text-primary-foreground'
                    )}
                  >
                    {member.display_name.charAt(0).toUpperCase()}
                  </AvatarFallback>
                </Avatar>

                <div className="min-w-0 grow basis-[min(9rem,100%)]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="min-w-0 font-medium">{choices[index].name}</span>
                    {member.role === 'admin' && (
                      <Badge
                        variant="default"
                        className="min-h-5 max-w-full gap-1 px-1.5 hover:bg-primary"
                      >
                        <Shield aria-hidden className="size-3 shrink-0" />
                        {tMember('role.admin')}
                      </Badge>
                    )}
                    {member.is_virtual && (
                      <Badge variant="outline" className="min-h-5 max-w-full">
                        {tMember('role.virtual')}
                      </Badge>
                    )}
                  </div>
                  {!member.is_virtual && (
                    <p className="text-xs text-muted-foreground">@{member.username}</p>
                  )}
                  {isClickableVirtual && (
                    <p className="text-xs text-primary font-medium mt-0.5">
                      {tMember('convertVirtual.clickHint')}
                    </p>
                  )}
                </div>

                {/* 加好友（ROADMAP #12）- 已登入、非虛擬成員、不是自己 */}
                {currentUser && !member.is_virtual && member.id !== currentUser.id && (
                  <div className="min-w-0 max-w-full">
                    <AddFriendButton targetUserId={member.id} member />
                  </div>
                )}

                {/* 管理員操作按鈕 - 僅管理員且不是自己 */}
                {isCurrentUserAdmin && member.id !== currentUser?.id && (
                  <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                    {!member.is_virtual ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className={actionStyle}
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleAdmin(member);
                        }}
                      >
                        {member.role === 'admin' ? (
                          <Shield aria-hidden className="text-warning" />
                        ) : (
                          <ShieldCheck aria-hidden className="text-primary" />
                        )}
                        {tMember(member.role === 'admin' ? 'demoteFromAdmin' : 'promoteToAdmin')}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        className={actionStyle}
                        onClick={(event) => {
                          event.stopPropagation();
                          onCopyInviteLink(member);
                        }}
                      >
                        <Link aria-hidden />
                        {tMember('copyClaimLink')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      className={cn(
                        actionStyle,
                        'text-destructive-text hover:bg-destructive/10 hover:text-destructive-text'
                      )}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRemoveMember(member);
                      }}
                    >
                      <UserMinus aria-hidden />
                      {tMember('remove')}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
