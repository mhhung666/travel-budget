import { Redirect } from 'expo-router';
import { useContext, useSyncExternalStore } from 'react';
import { ActivityIndicator } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDraftCatalog } from '@/features/localDrafts/provider';
import { useMessages } from '@/i18n/useMessages';
import { localDate } from '@/i18n/format';
import { useOnline } from '@/providers/useOnline';
import { DayContext } from './DayLink';
import { type DayController, selectedToday } from './controller';
import { deviceZone } from './plan';

export function TodayLink() {
  const controller = useContext(DayContext);
  const { status } = useAuth();
  const online = useOnline();
  if (status === 'local' || !online) return <Redirect href="/drafts" />;
  return controller ? <Destination controller={controller} /> : <Redirect href="/trips" />;
}

function Destination({ controller }: { controller: DayController }) {
  const { user, manager } = useAuth();
  const t = useMessages();
  const { catalog } = useDraftCatalog();
  const { ready, selection } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );
  if (!ready) return <ActivityIndicator style={{ flex: 1 }} accessibilityLabel={t.restoreTitle} />;
  const owner = user && { accountId: user.id, environment: manager.api.environment };
  return selectedToday(selection, owner, localDate(), deviceZone(), (scope, id) =>
    catalog.isVisible(scope, id)
  ) ? (
    <Redirect href={{ pathname: '/trips/[id]/itinerary', params: { id: selection.tripId } }} />
  ) : (
    <Redirect href="/trips" />
  );
}
