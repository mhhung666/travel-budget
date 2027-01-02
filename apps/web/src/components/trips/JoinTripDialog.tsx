'use client';
import { ledgerErrorMessage } from '@/lib/ledgerErrorMessage';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { confirmWebWrite } from '@/lib/confirmedWebWrites';
import { useQueryClient } from '@tanstack/react-query';
import { clearTripAccessModes } from '@/hooks/queries/fetcher';
import type { Trip } from '@/types';
import { rememberNewJoin } from '@/components/friends/TripFriendPrompt';
import { parseTripInvitation } from '@/lib/tripInvite';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

interface JoinTripDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (trip: Pick<Trip, 'id'>) => void;
}

export default function JoinTripDialog({ open, onClose, onSuccess }: JoinTripDialogProps) {
  const t = useTranslations('trips');
  const tLedger = useTranslations('ledger');
  const tCommon = useTranslations('common');

  const client = useQueryClient();
  const [joinTripId, setJoinTripId] = useState('');
  const [error, setError] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  const handleClose = () => {
    setError('');
    setJoinTripId('');
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const invitation = parseTripInvitation(joinTripId);
    if (!invitation) {
      setError(t('join.invalidInvite'));
      return;
    }
    setIsJoining(true);

    try {
      const joinedTrip = (await confirmWebWrite(client, {
        operation: 'trip.join',
        body: { client_request_id: crypto.randomUUID(), invite_code: invitation.code },
      })) as Pick<Trip, 'id'> & { alreadyMember?: boolean };
      clearTripAccessModes();
      rememberNewJoin(client, joinedTrip, invitation.by);
      handleClose();
      onSuccess(joinedTrip);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError(tCommon('error.unknown'));
      }
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => !val && handleClose()}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-24px)] grid-cols-1 overflow-y-auto rounded-2xl p-[min(1.5rem,5vw)] [overflow-wrap:anywhere] sm:max-w-[425px]">
        <DialogHeader className="text-left">
          <DialogTitle className="flex min-h-11 items-center pr-8">{t('join.title')}</DialogTitle>
          <DialogDescription>{t('join.description')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
              <AlertDescription>{ledgerErrorMessage(error, tLedger)}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="tripId">{t('join.tripId')}</Label>
            <Input
              id="tripId"
              aria-describedby="trip-friend-hint"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              value={joinTripId}
              onChange={(e) => setJoinTripId(e.target.value)}
              required
              placeholder={t('join.tripIdPlaceholder')}
            />
            <p id="trip-friend-hint" className="text-sm leading-relaxed text-muted-foreground">
              {t('join.friendHint')}
            </p>
          </div>

          <DialogFooter className="gap-2 sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              className="h-auto whitespace-normal"
              onClick={handleClose}
            >
              {tCommon('cancel')}
            </Button>
            <Button type="submit" className="h-auto whitespace-normal" disabled={isJoining}>
              {isJoining ? t('quickJoin.joining') : t('join.joinButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
