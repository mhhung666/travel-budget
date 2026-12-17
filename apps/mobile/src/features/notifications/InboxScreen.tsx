import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';
import { router, useIsFocused, useNavigation } from 'expo-router';
import { focusManager, onlineManager, useQueryClient } from '@tanstack/react-query';
import { inboxLimit, type InboxItem } from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import { goBack } from '@/components/navigation';
import { PageHeader } from '@/components/screen';
import { Text } from '@/components/Text';
import { Action, Copy, Icon, Notice, Page, usePalette } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage } from '@/features/auth/errorMessage';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { formatInstant } from '@/i18n/format';
import { formatIcuMessage } from '@/i18n/icu';
import { inboxMessages } from '@/i18n/inboxMessages';
import { useAppLocale, useMessages } from '@/i18n/useMessages';
import { useOnline } from '@/providers/useOnline';
import { radius, sizing, spacing, typography } from '@/theme/tokens';
import { InboxSession, badgeKey } from './inbox';

export function InboxScreen() {
  const { manager, user, status } = useAuth();
  const focused = useIsFocused();
  const active = useSyncExternalStore(focusManager.subscribe, () => focusManager.isFocused());
  const online = useOnline();
  const t = inboxMessages[useAppLocale()];
  if (status !== 'signedIn' || !user || !focused || !active) return null;
  return (
    <Page>
      <PageHeader
        title={t.title}
        backLabel={t.back}
        onBack={() => goBack('/trips')}
        backTestID="inbox-back"
      />
      {online ? (
        <InboxList
          key={`${manager.api.environment}:${user.id}:${manager.getSignInVersion()}`}
          userId={user.id}
        />
      ) : (
        <Notice tone="warning">{t.offline}</Notice>
      )}
    </Page>
  );
}

function InboxList({ userId }: { userId: string }) {
  const { manager } = useAuth();
  const { catalog } = useDraftCatalog();
  const client = useQueryClient();
  const navigation = useNavigation();
  const locale = useAppLocale();
  const t = inboxMessages[locale];
  const common = useMessages();
  const environment = manager.api.environment;
  const [session] = useState(
    () =>
      new InboxSession(
        manager,
        () => navigation.isFocused() && onlineManager.isOnline() && focusManager.isFocused(),
        () => {
          const scope = { environment, accountId: userId };
          const check = catalog.captureAccess(scope);
          return (tripId) => {
            check(tripId);
            if (!catalog.isVisible(scope, tripId)) throw new ApiError('NOT_FOUND', 404);
          };
        }
      )
  );
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  useEffect(() => {
    session.start();
    const timer = setInterval(() => void session.refresh(), 60_000);
    return () => {
      clearInterval(timer);
      session.stop();
    };
  }, [session]);
  const visible = state.data?.items.filter(
    (item) => !item.tripId || catalog.isVisible({ environment, accountId: userId }, item.tripId)
  );
  const suppressed = state.data?.items.length !== visible?.length;
  const mark = (item: InboxItem | 'all') =>
    void session.mark(item, (target) => {
      void client.invalidateQueries({ queryKey: badgeKey(manager, userId) });
      if (target.target === 'friends') {
        router.push('/friends');
      } else {
        const { tripId: id } = target;
        for (const key of new Set(['trip', target.target])) {
          void client.invalidateQueries({ queryKey: [environment, userId, key, id] });
        }
        const pathname =
          target.target === 'expenses'
            ? '/trips/[id]/expenses'
            : target.target === 'settlement'
              ? '/trips/[id]/settlement'
              : '/trips/[id]';
        router.navigate({ pathname, params: { id } });
      }
    });
  return (
    <>
      {state.notice && (
        <Notice announce="polite" tone={state.notice === 'marked' ? 'success' : 'warning'}>
          {t[state.notice]}
        </Notice>
      )}
      {!!state.error && <Notice tone="danger">{errorMessage(state.error, common)}</Notice>}
      {state.busy && !state.data && (
        <Notice role="status" announce="polite">
          {common.loading}
        </Notice>
      )}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.small,
          flexWrap: 'wrap',
        }}
      >
        {state.data && !suppressed && (
          <Copy>{formatIcuMessage(locale, t.count, { count: state.data.unreadCount })}</Copy>
        )}
        <View style={{ maxWidth: '100%' }}>
          <Action
            testID="inbox-refresh"
            variant="ghost"
            label={state.error ? common.retry : common.refresh}
            disabled={state.busy}
            onPress={() => void session.refresh()}
          />
        </View>
        {!!state.data?.unreadCount && !!visible?.length && !suppressed && (
          <View style={{ maxWidth: '100%' }}>
            <Action
              testID="inbox-all"
              variant="secondary"
              label={t.markAll}
              icon="check"
              disabled={state.busy}
              onPress={() => mark('all')}
            />
          </View>
        )}
      </View>
      {visible?.length === inboxLimit && (
        <Copy>{formatIcuMessage(locale, t.limit, { limit: inboxLimit })}</Copy>
      )}
      {visible?.length === 0 && <Copy>{t.empty}</Copy>}
      {!!visible?.length && (
        <View style={{ gap: spacing.small }}>
          {visible.map((item) => (
            <InboxRow key={item.id} item={item} disabled={state.busy} onPress={() => mark(item)} />
          ))}
        </View>
      )}
    </>
  );
}

function InboxRow({
  item,
  disabled,
  onPress,
}: {
  item: InboxItem;
  disabled: boolean;
  onPress: () => void;
}) {
  const locale = useAppLocale();
  const t = inboxMessages[locale];
  const p = usePalette();
  const [focused, setFocused] = useState(false);
  const event = formatIcuMessage(locale, t[item.type], { actor: item.actorName || t.someone });
  const message = [event, item.tripId && item.description].filter(Boolean).join(' · ');
  const byline = [item.tripId && item.tripName, formatInstant(Date.parse(item.createdAt), locale)]
    .filter(Boolean)
    .join(' · ');
  const status = item.read ? t.read : t.unread;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[status, message, byline].join('. ')}
      accessibilityHint={item.read ? undefined : t.open}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={'inbox-row-' + item.id}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: sizing.touch,
        borderWidth: focused ? 2 : sizing.border,
        borderColor: focused ? p.focus : p.border,
        backgroundColor: pressed || !item.read ? p.selected : p.surface,
        borderRadius: radius.control,
        padding: spacing.compact,
        flexDirection: 'row',
        gap: spacing.small,
        alignItems: 'center',
      })}
    >
      <View style={{ flex: 1, gap: spacing.tiny }}>
        <Text
          style={[typography.label, { color: item.read ? p.muted : p.primary, fontWeight: '600' }]}
        >
          {status}
        </Text>
        <Text style={[typography.body, { color: p.text, fontWeight: item.read ? '400' : '700' }]}>
          {message}
        </Text>
        <Text style={[typography.label, { color: p.muted }]}>{byline}</Text>
      </View>
      <Icon name="chevron-right" color={p.muted} />
    </Pressable>
  );
}
