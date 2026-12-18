import { queryOptions } from '@tanstack/react-query';
import { travelMapSchema } from '@travel-budget/contracts';
import type { SessionManager } from '@/api/session';
import type { DraftCatalog } from '@/features/localDrafts/catalog';

type Source = Pick<SessionManager, 'requestAs' | 'getSignInVersion'> & {
  api: Pick<SessionManager['api'], 'environment'>;
};

export function travelMapOptions(
  manager: Source,
  actor: string,
  date: string,
  catalog: Pick<DraftCatalog, 'captureAccess' | 'isVisible'>
) {
  const scope = { environment: manager.api.environment, accountId: actor };
  return queryOptions({
    queryKey: [scope.environment, actor, 'travel-map', manager.getSignInVersion(), date],
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    queryFn: async ({ signal }) => {
      const authorized = catalog.captureAccess(scope);
      const data = await manager.requestAs(
        actor,
        '/me/map?date=' + encodeURIComponent(date),
        travelMapSchema,
        { signal }
      );
      return data.trips.filter((trip) => {
        authorized(trip.id);
        return catalog.isVisible(scope, trip.id);
      });
    },
  });
}
