import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Action, Notice } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage, isAccessDenied } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { requestInvitation } from '@/features/tripEntry/requestInvitation';
import { useMessages } from '@/i18n/useMessages';
import { useOnline } from '@/providers/useOnline';

type Feedback = 'busy' | 'copied' | 'failed' | { error: unknown };

export function CopyInvitationAction({ tripId, disabled }: { tripId: string; disabled: boolean }) {
  const { manager, user } = useAuth();
  const { catalog } = useDraftCatalog();
  const t = useMessages();
  const online = useOnline();
  const [feedback, setFeedback] = useState<Feedback>();
  const pending = useRef<AbortController | null>(null);
  const accountId = user?.id;
  const environment = manager.api.environment;
  const session = manager.getSignInVersion();
  const scope = accountId ? { accountId, environment } : null;
  const access = scope && catalog.accessVersion(scope, tripId);

  useLayoutEffect(() => {
    const cancel = () => {
      pending.current?.abort();
      pending.current = null;
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        cancel();
        setFeedback(undefined);
      }
    });
    return () => {
      pending.current?.abort();
      subscription.remove();
    };
  }, [accountId, environment, session, tripId, access, online, disabled]);

  const copy = async () => {
    if (pending.current || !scope || disabled || !online) return;
    const controller = new AbortController();
    const current = () =>
      !controller.signal.aborted &&
      AppState.currentState === 'active' &&
      manager.getSignInVersion() === session &&
      manager.api.environment === environment &&
      catalog.isVisible(scope, tripId) &&
      catalog.accessVersion(scope, tripId) === access;
    if (!current()) return;
    pending.current = controller;
    setFeedback('busy');
    try {
      const { url } = await requestInvitation(manager, scope.accountId, tripId, controller.signal);
      if (!current()) return;
      const copied = await Clipboard.setStringAsync(url, { android: { isSensitive: true } }).catch(
        () => false
      );
      if (current()) setFeedback(copied ? 'copied' : 'failed');
    } catch (error) {
      if (!current()) return;
      setFeedback({ error });
      if (isAccessDenied(error)) await catalog.deny(scope, tripId).catch(() => undefined);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!current()) setFeedback(undefined);
      }
    }
  };

  return (
    <>
      <Action
        testID="trip-copy-invitation"
        label={t.copyInvitation}
        icon="copy"
        variant="secondary"
        disabled={disabled || !online || !scope}
        busy={feedback === 'busy'}
        onPress={() => void copy()}
      />
      {feedback === 'copied' && (
        <Notice testID="trip-invitation-copied" tone="success" announce="polite">
          {t.copiedInvitation} {t.invitationWarning}
        </Notice>
      )}
      {feedback === 'failed' && <Notice tone="warning">{t.copyFailed}</Notice>}
      {typeof feedback === 'object' && (
        <Notice tone="warning">{errorMessage(feedback.error, t)}</Notice>
      )}
    </>
  );
}
