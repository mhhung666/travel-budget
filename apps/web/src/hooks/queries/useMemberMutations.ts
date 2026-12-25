'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addVirtualMember, addFriendsToTrip, removeMember, updateMemberRole } from '@/actions';
import type { ActionResult } from '@/actions';
import { tripKeys } from './keys';
import type { Member, TripWithMembers, TripShell } from '@/types';
import { invalidateOtherTripRoute, refreshTripList } from './tripListCache';
import { clearTripAccessModes } from './fetcher';

async function unwrap<T>(p: Promise<ActionResult<T>>): Promise<T> {
  const result = await p;
  if (!result.success) throw new Error(result.error);
  return result.data;
}

/**
 * Member management mutations (add virtual / remove / toggle role).
 *
 * Membership changes ripple through most trip views, so on success these
 * invalidate the members, detail (member count), expenses, settlement queries
 * for this trip plus the cross-trip list. Keeps the React-Query-backed pages
 * consistent after edits made on the settings page.
 */
export function useMemberMutations(tripId: string) {
  const queryClient = useQueryClient();
  const membersKey = tripKeys.members(tripId);
  const refresh = async (change?: (members: Member[]) => Member[]) => {
    clearTripAccessModes();
    if (change) {
      await queryClient.cancelQueries({ queryKey: membersKey });
      queryClient.setQueryData<Member[]>(membersKey, (members) => members && change(members));
    }
    // Adding friends returns only a count. Wait for the authoritative roster
    // in that case instead of guessing who accepted or was already present.
    const reloading = queryClient.invalidateQueries({ queryKey: membersKey });
    if (!change) await reloading;
    const members = queryClient.getQueryData<Member[]>(membersKey);
    if (members) {
      queryClient.setQueryData<TripShell>(tripKeys.shell(tripId), (shell) =>
        shell?.role ? { ...shell, member_count: members.length } : shell
      );
      queryClient.setQueryData<TripWithMembers[]>(tripKeys.list, (trips) =>
        trips?.map((trip) =>
          trip.id === tripId || trip.hash_code === tripId
            ? { ...trip, member_count: members.length }
            : trip
        )
      );
    }
    invalidateOtherTripRoute(queryClient, tripId);
    refreshTripList(queryClient);
    for (const key of [
      tripKeys.shell,
      tripKeys.detail,
      tripKeys.expenses,
      tripKeys.settlement,
      tripKeys.stats,
      tripKeys.activity,
    ])
      void queryClient.invalidateQueries({ queryKey: key(tripId) });
  };

  const addVirtual = useMutation({
    mutationFn: (displayName: string) =>
      unwrap(addVirtualMember(tripId, { display_name: displayName.trim() })),
    onSuccess: (member) =>
      refresh((members) =>
        members.some((m) => m.id === member.id) ? members : [...members, member]
      ),
  });

  // 從好友一次挑選多人加入（ROADMAP #12 Phase 3）
  const addFriends = useMutation({
    mutationFn: (friendIds: string[]) =>
      unwrap(addFriendsToTrip(tripId, { friend_ids: friendIds })),
    onSuccess: () => refresh(),
  });

  const remove = useMutation({
    mutationFn: (memberId: string) => unwrap(removeMember(tripId, memberId)),
    onSuccess: (_, id) => refresh((members) => members.filter((member) => member.id !== id)),
  });

  const toggleRole = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: 'admin' | 'member' }) =>
      unwrap(updateMemberRole(tripId, memberId, role)),
    onSuccess: (_, { memberId, role }) =>
      refresh((members) =>
        members.map((member) => (member.id === memberId ? { ...member, role } : member))
      ),
  });

  return { addVirtual, addFriends, remove, toggleRole };
}
