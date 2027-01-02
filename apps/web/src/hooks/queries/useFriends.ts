'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getFriends,
  getSharedFriendTrips,
  getFriendLink,
  changeFriendLink,
  findFriend,
  blockFriendInvites,
  getBlockedFriends,
  unblockFriendInvites,
  resendFriendRequest,
  sendFriendRequest,
  acceptFriendRequest,
  declineFriendRequest,
  removeFriend,
} from '@/actions';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { toLocalDateInputValue } from '@/lib/dateInput';
import { unwrapActionResult } from '@/lib/actionQuery';
import type { FriendLinkChange, FriendLookup } from '@/types';
import { friendKeys, notificationKeys } from './keys';

export function useFriends(enabled = true, live = false) {
  const account = useExpectedAccount();
  const client = useQueryClient();
  return useQuery({
    queryKey: friendKeys.all,
    queryFn: async ({ signal }) => {
      const data = unwrapActionResult(await getFriends(account));
      if (!signal.aborted)
        client.setQueryData(notificationKeys.friendRequests, data.incoming.length);
      return data;
    },
    enabled,
    refetchOnMount: live ? 'always' : true,
    refetchOnWindowFocus: live ? 'always' : false,
    refetchInterval: live ? 60_000 : false,
  });
}

// These queries are never persisted. In particular, the link stays out of the offline cache.
const linkKey = ['friend-private', 'link'] as const;
const sharedTripsKey = ['friend-private', 'trips'] as const;
const blocksKey = ['friend-private', 'blocks'] as const;
const onlineOnly = { networkMode: 'always', retry: false, gcTime: 0 } as const;

// Never persist private trip titles alongside the offline friend roster.
export function useSharedFriendTrips(enabled = true, live = false) {
  const account = useExpectedAccount();
  return useQuery({
    queryKey: sharedTripsKey,
    enabled: enabled && !!account,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: live,
    refetchInterval: live ? 60_000 : false,
    retry: false,
    queryFn: async () =>
      unwrapActionResult(await getSharedFriendTrips(toLocalDateInputValue(), account)),
  });
}

export function useFriendLink() {
  const account = useExpectedAccount();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: linkKey,
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async () => unwrapActionResult(await getFriendLink(account)),
  });
  const change = useMutation({
    ...onlineOnly,
    mutationFn: async (input: FriendLinkChange) =>
      unwrapActionResult(await changeFriendLink(input, account)),
    onMutate: () => client.cancelQueries({ queryKey: linkKey }),
    onSuccess: (link) => client.setQueryData(linkKey, link),
    onError: () => client.invalidateQueries({ queryKey: linkKey }),
  });
  return { query, change };
}

export function useFriendLookup() {
  const account = useExpectedAccount();
  return useMutation({
    ...onlineOnly,
    mutationFn: async (lookup: FriendLookup) =>
      unwrapActionResult(await findFriend(lookup, account)),
  });
}

export function useFriendPreview(code: string) {
  const account = useExpectedAccount();
  return useQuery({
    ...onlineOnly,
    queryKey: ['friend-private', 'preview', code],
    queryFn: async () => unwrapActionResult(await findFriend({ code }, account)),
    staleTime: 'static',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useBlockedFriends() {
  const account = useExpectedAccount();
  return useQuery({
    queryKey: blocksKey,
    gcTime: 0,
    staleTime: 0,
    queryFn: async () => unwrapActionResult(await getBlockedFriends(account)),
  });
}

export function useFriendMutations(code?: string) {
  const account = useExpectedAccount();
  const client = useQueryClient();
  // A lost response may hide a committed change. Re-read, never replay a friend operation.
  const options = {
    ...onlineOnly,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: notificationKeys.all });
      void client.invalidateQueries({ queryKey: blocksKey });
      void client.invalidateQueries({ queryKey: sharedTripsKey });
      return client.invalidateQueries({ queryKey: friendKeys.all });
    },
  };
  const send = useMutation({
    ...options,
    mutationFn: async (id: string) =>
      unwrapActionResult(await sendFriendRequest(id, account, code)),
  });
  const accept = useMutation({
    ...options,
    mutationFn: async (id: string) => unwrapActionResult(await acceptFriendRequest(id, account)),
  });
  const decline = useMutation({
    ...options,
    mutationFn: async (id: string) => unwrapActionResult(await declineFriendRequest(id, account)),
  });
  const remove = useMutation({
    ...options,
    mutationFn: async (id: string) => unwrapActionResult(await removeFriend(id, account)),
  });
  const resend = useMutation({
    ...options,
    mutationFn: async (id: string) => unwrapActionResult(await resendFriendRequest(id, account)),
  });
  const block = useMutation({
    ...options,
    mutationFn: async (id: string) => unwrapActionResult(await blockFriendInvites(id, account)),
  });
  const unblock = useMutation({
    ...options,
    mutationFn: async (id: string) => unwrapActionResult(await unblockFriendInvites(id, account)),
  });

  return { send, accept, decline, remove, resend, block, unblock };
}
