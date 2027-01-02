'use client';

import { useEffect, useState } from 'react';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, UserPlus } from 'lucide-react';
import { takeTripFriendPrompt } from '@/actions';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { Button } from '@/components/ui/button';
import { useFriendMutations } from '@/hooks/queries/useFriends';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { unwrapActionResult } from '@/lib/actionQuery';
import { useFriendFeedback } from './friendFeedback';

const joinedKey = (id: string) => ['friend-private', 'joined', id] as const;

/** Only an explicit fresh join hands off to the landing page. No deep link, refresh or recovery. */
export function rememberNewJoin(
  client: QueryClient,
  trip: { id: string; alreadyMember?: boolean },
  by?: string
) {
  if (trip.alreadyMember === false)
    client.setQueryData(joinedKey(trip.id), { tripId: trip.id, by });
}

type NewJoin = { tripId: string; by?: string };

export function TripFriendPrompt({ tripId }: { tripId: string }) {
  const client = useQueryClient();
  const [joined] = useState(() => client.getQueryData<NewJoin>(joinedKey(tripId)));
  useEffect(() => {
    if (joined) client.removeQueries({ queryKey: joinedKey(joined.tripId), exact: true });
  }, [joined, client]);
  return joined && joined.tripId === tripId ? <Suggestion joined={joined} /> : null;
}

function Suggestion({ joined }: { joined: NewJoin }) {
  const account = useExpectedAccount();
  const online = useOnlineStatus();
  const { t, toast, onError } = useFriendFeedback();
  const { send } = useFriendMutations();
  const [dismissed, setDismissed] = useState(false);
  // The suggestion is optional. Never delay navigation, retry a claim, or reopen on focus.
  const { data } = useQuery({
    queryKey: ['friend-private', 'prompt', joined.tripId],
    queryFn: async () => unwrapActionResult(await takeTripFriendPrompt(joined, account)),
    enabled: !!account && online && !dismissed,
    retry: false,
    staleTime: 'static',
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (!data || !online || dismissed) return null;
  const { user, organizer } = data;
  const done = ({ status }: { status: string }) => {
    toast({ title: t(status === 'accepted' ? 'accepted' : 'requestSent') });
    setDismissed(true);
  };
  return (
    <aside
      aria-label={t('addFriend')}
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 [overflow-wrap:anywhere]"
    >
      <div className="min-w-0 flex-1 basis-60 space-y-1" aria-live="polite">
        <p className="font-medium">
          {t(organizer ? 'askOrganizer' : 'askSharer', { name: user.display_name })}
        </p>
        <p className="text-sm text-muted-foreground">
          <bdi dir="ltr">@{user.username}</bdi> · {t('nextTime')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="h-auto whitespace-normal"
          disabled={send.isPending}
          onClick={() => send.mutate(user.id, { onSuccess: done, onError })}
        >
          {send.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <UserPlus aria-hidden />
          )}
          {t('becomeFriends')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-auto whitespace-normal"
          onClick={() => setDismissed(true)}
        >
          {t('skip')}
        </Button>
      </div>
    </aside>
  );
}
