import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { onlineManager } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { FormPage } from '@/components/screen';
import { Action, Card, Notice } from '@/components/ui';
import { goBack } from '@/components/navigation';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage } from '@/features/auth/errorMessage';
import { BaseCurrencyField } from '@/features/tripEntry/BaseCurrencyField';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { currencyMessages } from '@/i18n/currencyMessages';
import { useOnline } from '@/providers/useOnline';
import { CurrencyPreferenceEditor } from './CurrencyPreferenceEditor';

export function CurrencyPreferenceScreen() {
  const { manager, status, user } = useAuth();
  if (status !== 'signedIn' || !user) return null;
  return (
    <CurrencyForm key={`${manager.api.environment}:${user.id}:${manager.getSignInVersion()}`} />
  );
}

function CurrencyForm() {
  const { manager } = useAuth();
  const t = useMessages();
  const copy = currencyMessages[useAppLocale()].display;
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [editor] = useState(
    () =>
      new CurrencyPreferenceEditor(
        manager,
        () => onlineManager.isOnline() && AppState.currentState === 'active'
      )
  );
  const state = useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getSnapshot);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) editor.dispose();
      });
    };
  }, [editor]);
  useFocusEffect(
    useCallback(() => {
      if (online) void editor.read();
    }, [editor, online])
  );
  const saving = state.busy === 'saving';
  usePreventRemove(saving, () => {});
  return (
    <FormPage title={copy.title} backLabel={t.backShort} busy={saving} onBack={() => goBack('/me')}>
      {!online && <Notice tone="warning">{copy.offline}</Notice>}
      {state.uncertain && <Notice tone="warning">{copy.uncertain}</Notice>}
      {online && !!state.error && !state.uncertain && (
        <Notice tone="danger">
          {state.error instanceof ApiError && state.error.code === 'PROFILE_OFFLINE'
            ? copy.offline
            : errorMessage(state.error, t)}
        </Notice>
      )}
      {state.saved && <Notice tone="success">{copy.saved}</Notice>}
      {state.busy && <Notice>{saving ? copy.saving : t.loading}</Notice>}
      {state.current && !state.uncertain && (
        <Card>
          <BaseCurrencyField
            purpose="display"
            value={state.current}
            codes={state.codes}
            disabled={!online || !!state.busy}
            open={open}
            onOpenChange={setOpen}
            onChange={(code) => void editor.choose(code)}
          />
        </Card>
      )}
      <Action
        testID="display-currency-read"
        variant="secondary"
        label={state.uncertain ? t.checkResult : state.error ? t.retry : t.refresh}
        busy={!!state.busy}
        disabled={!online}
        onPress={() => void editor.read()}
      />
    </FormPage>
  );
}
