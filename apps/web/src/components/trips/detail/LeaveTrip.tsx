'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { update } from 'idb-keyval';
import { LogOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { leaveTrip, previewLeaveTrip } from '@/actions/leaveTrip.actions';
import { useExpectedAccount } from '@/components/providers/PrivateScope';
import { useQueryPersistenceControls } from '@/components/providers/QueryProvider';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { checkLocalDeletion } from '@/lib/accountDeletionLocal';
import { getQueryPersistKey } from '@/lib/queryPersister';
import { clearSessionResponseCaches } from '@/lib/sessionCaches';
import { checkTabAccount, retireSessionDocuments } from '@/lib/sessionChange';
import { forgetTripTickets } from '@/lib/ticketStorage';
import type { Member } from '@/types';

type Stage =
  | 'closed'
  | 'loading'
  | 'saving'
  | 'blocked'
  | 'unsynced'
  | 'failed'
  | 'changed'
  | { name: string; accessRevision: string };
const button = 'h-auto min-h-11 whitespace-normal';

// Lists, maps and reports can contain private details too. Stop pending snapshot
// writes in all tabs and discard read data without deleting queued mutations.
async function exitTrip(account: string, trip: string) {
  const scope = 'user:' + account;
  retireSessionDocuments();
  await Promise.allSettled([
    update<string | undefined>(getQueryPersistKey(scope), (snapshot) => {
      if (!snapshot) return snapshot;
      const saved = JSON.parse(snapshot);
      saved.clientState.queries = [];
      return JSON.stringify(saved);
    }),
    clearSessionResponseCaches(),
    forgetTripTickets(trip, scope),
  ]);
  window.location.replace(ROUTES.TRIPS);
}

interface Props {
  tripId: string;
  isAdmin: boolean;
  members: Pick<Member, 'id' | 'role' | 'is_virtual'>[];
}

export function LeaveTrip({ tripId, isAdmin, members }: Props) {
  const t = useTranslations('trip.leave');
  const common = useTranslations('common');
  const account = useExpectedAccount();
  const online = useOnlineStatus();
  const client = useQueryClient();
  const { hasPausedMutations } = useQueryPersistenceControls();
  const [stage, setStage] = useState<Stage>('closed');
  const read = useRef(0);
  const saving = useRef(false);
  const soleAdmin =
    isAdmin &&
    !members.some(
      (member) => member.id !== account && member.role === 'admin' && !member.is_virtual
    );

  async function preview() {
    const attempt = ++read.current;
    setStage('loading');
    try {
      const result = checkTabAccount(await previewLeaveTrip(tripId, account));
      if (attempt !== read.current) return;
      if (result.success) setStage(result.data.canLeave ? result.data : 'blocked');
      else if (result.code === 'NOT_FOUND') await exitTrip(account, tripId);
      else setStage('failed');
    } catch {
      if (attempt === read.current) setStage('failed');
    }
  }

  async function confirm() {
    if (saving.current || typeof stage !== 'object' || !navigator.onLine) return;
    saving.current = true;
    setStage('saving');
    try {
      const local = await checkLocalDeletion(account);
      if (local !== 'ready' || hasPausedMutations() || client.isMutating()) {
        setStage('unsynced');
        return;
      }
      if (!navigator.onLine) return setStage('failed');
      const result = checkTabAccount(
        await leaveTrip(tripId, stage.accessRevision, crypto.randomUUID(), account)
      );
      if (result.success || result.code === 'NOT_FOUND') await exitTrip(account, tripId);
      else setStage(result.code === 'RESOURCE_CHANGED' ? 'changed' : 'failed');
    } catch {
      setStage('failed');
    } finally {
      saving.current = false;
    }
  }

  if (!account) return null;
  const ready = typeof stage === 'object';
  const retry = stage === 'failed' || stage === 'changed' || stage === 'unsynced';
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <AlertDialog
        open={stage !== 'closed'}
        onOpenChange={(open) => {
          if (saving.current) return;
          if (open) void preview();
          else {
            read.current++;
            setStage('closed');
          }
        }}
      >
        <AlertDialogTrigger asChild>
          <Button variant="outline" className={button} disabled={!online || soleAdmin}>
            <LogOut aria-hidden />
            {t('action')}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent className="max-h-[85dvh] w-[calc(100%_-_2rem)] overflow-y-auto rounded-xl [overflow-wrap:anywhere]">
          <AlertDialogTitle>
            {ready ? t('confirm', { name: stage.name }) : t('action')}
          </AlertDialogTitle>
          <AlertDialogDescription role={retry ? 'alert' : 'status'}>
            {ready
              ? t('effect')
              : stage === 'loading' || stage === 'saving' || stage === 'closed'
                ? common('loading')
                : t(stage)}
          </AlertDialogDescription>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel disabled={stage === 'saving'} className={button}>
              {common('cancel')}
            </AlertDialogCancel>
            {ready && (
              <Button
                variant="destructive"
                className={button}
                disabled={!online || soleAdmin}
                onClick={confirm}
              >
                {t('action')}
              </Button>
            )}
            {retry && (
              <Button className={button} disabled={!online} onClick={preview}>
                {t('refresh')}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {(soleAdmin || !online) && (
        <p className="flex-1 basis-64 text-sm text-muted-foreground">
          {t(soleAdmin ? 'blocked' : 'offline')}
        </p>
      )}
    </div>
  );
}
