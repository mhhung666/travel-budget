'use client';

import { useState } from 'react';
import { PasswordInput } from '@/components/PasswordInput';
import { useTranslations } from 'next-intl';
import type { Member } from '@/types';
import { Loader2 } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

interface LinkExistingMemberDialogProps {
  open: boolean;
  onClose: () => void;
  onSwitchToRegister: () => void;
  onSuccess?: () => void;
  virtualMember: Member | null;
  tripId: string;
}

// The lazy dialog stays mounted after its first use. Bind the credential
// fields to one opening and one invitation, even when switching modes.
export default function LinkExistingMemberDialog(props: LinkExistingMemberDialogProps) {
  if (!props.open || !props.virtualMember) return null;
  return <ClaimForm key={props.tripId + ':' + props.virtualMember.id} {...props} />;
}

function ClaimForm({
  open,
  onClose,
  onSwitchToRegister,
  onSuccess,
  virtualMember,
  tripId,
}: LinkExistingMemberDialogProps) {
  const t = useTranslations('member.convertVirtual');
  const tErr = useTranslations('member.convertVirtual.errors');
  const tAuth = useTranslations('auth.login');
  const tCommon = useTranslations('common');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const canSubmit = !loading && !!username.trim() && !!password;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!virtualMember || !canSubmit) return;

    setError('');
    setLoading(true);

    try {
      const response = await fetch(`/api/public/v2/trips/${tripId}/link-member`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          virtualUserId: virtualMember.id,
          username: username.trim(),
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        // Public API returns a structured error code; map it to localized copy.
        const code = data.error as string | undefined;
        setError(code && tErr.has(code) ? tErr(code) : t('error'));
        return;
      }

      if (onSuccess) {
        onSuccess();
      } else {
        window.location.reload();
      }
    } catch {
      setError(t('error'));
    } finally {
      setPassword('');
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t('linkTitle')}</DialogTitle>
          <DialogDescription>
            {t('linkDescription', { name: virtualMember?.display_name || '' })}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {error && (
            <Alert variant="destructive">
              <AlertTitle>{tCommon('errorTitle')}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="link-username">{tAuth('username')}</Label>
            <Input
              disabled={loading}
              id="link-username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="link-password">{tAuth('password')}</Label>
            <PasswordInput
              label={tAuth('password')}
              disabled={loading}
              id="link-password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <div className="text-center text-sm text-muted-foreground mt-2">
            {t('noAccount')}{' '}
            <button
              type="button"
              disabled={loading}
              onClick={onSwitchToRegister}
              className="min-h-11 rounded-sm px-1 font-medium text-primary ring-offset-background hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {t('registerNew')}
            </button>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
              {tCommon('cancel')}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('linkButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
