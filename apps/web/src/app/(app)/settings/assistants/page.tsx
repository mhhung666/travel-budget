import { pendingReviews } from '@/lib/mcp/pendingReviews';
import { recentActivity } from '@/lib/mcp/activity';
import { headers } from 'next/headers';
import { PermissionEditor, type EditResult } from '@/components/settings/AssistantPermissions';
import { features, levelFor } from '@/lib/mcp/permissions';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import {
  tripScopes,
  requiresAcknowledgement,
  allTripAccess,
  requiresAdmin,
  scopeLabels,
} from '@/lib/mcp/access';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { AssistantTime } from '@/components/settings/AssistantTime';
import { AssistantConnections } from '@/components/settings/AssistantConnections';
import { SettingsSubpage } from '@/components/settings/SettingsSubpage';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { editPermissions, connections, memberTrips, revokeGrant } from '@/lib/mcp/oauth/grants';

export const dynamic = 'force-dynamic';
export default async function Assistants() {
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN);
  const t = await getTranslations('assistants');
  const oauth = oauthConfig();
  const actorId = session.userId;
  const db = (await dbConnect()).connection.db!;
  const authVersion = session.authVersion ?? 0;
  const records = await connections(db, actorId, authVersion);
  const ids = [...new Set(records.flatMap((grant) => grant.trips.map((trip) => trip.tripId)))];
  const memberships = records.some((g) => g.allTripScopes !== undefined)
    ? await memberTrips(db, actorId)
    : ids.length
      ? await memberTrips(db, actorId, ids)
      : [];
  const grants = records.map((g) =>
    g.allTripScopes === undefined ? g : { ...g, trips: allTripAccess(g.allTripScopes, memberships) }
  );
  const names = new Map(memberships.map((t) => [t.id, t.name]));
  const adminIds = new Set(memberships.filter((t) => t.isAdmin).map((t) => t.id));
  const [activity, available] = await Promise.all([
    recentActivity(
      db,
      actorId,
      records.map((g) => g._id)
    ),
    pendingReviews(db, actorId, records, memberships),
  ]);
  const reviews = available ?? [];
  function reviewLink(link: (typeof reviews)[number]) {
    return (
      <Link
        key={link.href}
        href={link.href}
        prefetch={false}
        className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 py-2 text-sm font-medium text-primary hover:underline"
      >
        {t(link.label)}
        <span className="flex flex-col gap-1 text-xs font-normal">
          <AssistantTime value={link.createdAt.toISOString()} label="created" />
          <AssistantTime value={link.expiresAt.toISOString()} label="expires" />
        </span>
      </Link>
    );
  }
  async function save(
    id: string,
    revision: number,
    _previous: EditResult,
    data: FormData
  ): Promise<EditResult> {
    'use server';
    const viewer = await getSession();
    const config = oauthConfig();
    if (
      !config ||
      !viewer ||
      viewer.userId !== actorId ||
      (viewer.authVersion ?? 0) !== authVersion ||
      (await headers()).get('origin') !== config.issuer
    )
      return 'failed';
    const db = (await dbConnect()).connection.db!;
    try {
      const result = await editPermissions(db, config, viewer, id, revision, data);
      if (!result) return 'failed';
      if (result === true || result === 'reauthorize' || result === 'canceled')
        revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
      return result === true ? 'saved' : result;
    } catch {
      return 'failed';
    }
  }
  async function revoke(id: string) {
    'use server';
    const viewer = await getSession();

    if (!viewer || viewer.userId !== actorId || (viewer.authVersion ?? 0) !== authVersion)
      return 'failed' as const;
    const db = (await dbConnect()).connection.db!;
    try {
      const result = await revokeGrant(db, viewer.userId, id);
      revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
      return result;
    } catch {
      const active = await connections(db, actorId, authVersion);
      if (active.some((g) => g._id === id)) return 'failed' as const;
      revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
      return 'inactive' as const;
    }
  }
  return (
    <SettingsSubpage title={t('title')}>
      <AssistantConnections
        endpoint={oauth?.resource}
        nextDraftExpiry={
          reviews.length ? Math.min(...reviews.map((d) => d.expiresAt.getTime())) : undefined
        }
        connections={grants.map((grant) => {
          const pending = reviews.filter((d) => d.grantId === grant._id);
          const draftRequirements = pending.map((d) => d.required);
          const rows = grant.trips.map((trip) => {
            const links = pending.filter((d) => d.tripId === trip.tripId);
            if (!links.length) return null;
            return (
              <li key={trip.tripId} className="break-words py-3">
                <div className="font-medium">{names.get(trip.tripId) ?? t('unavailable')}</div>
                {links.map(reviewLink)}
              </li>
            );
          });
          const effective =
            grant.allTripScopes ??
            grant.trips.flatMap((trip) =>
              names.has(trip.tripId)
                ? trip.scopes.filter((scope) => !requiresAdmin(scope) || adminIds.has(trip.tripId))
                : []
            );
          const summary = effective.some(requiresAcknowledgement)
            ? 'advancedAccess'
            : effective.some((s) => s.endsWith(':draft'))
              ? 'presetDraft'
              : effective.length
                ? 'presetRead'
                : 'basicOnly';
          return {
            id: grant._id,
            name: grant.clientName,
            range:
              grant.allTripScopes !== undefined
                ? t('permissions.all')
                : [
                    t('permissions.tripCount', { count: grant.trips.length }),
                    ...grant.trips
                      .map((trip) => names.get(trip.tripId))
                      .filter(Boolean)
                      .slice(0, 3),
                  ].join(' · ') + (grant.trips.length > 3 ? ' …' : ''),
            summary: t('permissions.' + summary),
            createdAt: grant.createdAt?.toISOString(),
            lastUsedAt: grant.lastUsedAt?.toISOString(),
            expiresAt: grant.expiresAt.toISOString(),
            autoRenew: grant.scope?.split(' ').includes('offline_access') ?? false,
            upgradedAt: grant.upgradedAt?.toISOString(),
            count: draftRequirements.length,
            revoke: revoke.bind(null, grant._id),
            permissions:
              grant.allTripScopes !== undefined ? (
                <div className="my-4 rounded-xl bg-muted/50 p-4">
                  <p className="font-semibold">{t('permissions.all')}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {t('permissions.allHint')}
                  </p>
                  <ul className="mt-3 space-y-2 text-sm">
                    {features.map((f) => (
                      <li
                        key={f.name}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>{t('permissions.features.' + f.name)}</span>
                        <strong className="rounded-md bg-background px-2 py-1 text-xs">
                          {t('permissions.levels.' + levelFor(f, grant.allTripScopes!))}
                          {((f.name === 'itinerary' &&
                            grant.allTripScopes!.includes('itinerary:edit')) ||
                            (f.name === 'expenses' &&
                              grant.allTripScopes!.includes('expenses:edit'))) &&
                            ' · ' + t('permissions.advanced')}
                          {((f.name === 'itinerary' &&
                            grant.allTripScopes!.includes('itinerary:delete')) ||
                            (f.name === 'expenses' &&
                              grant.allTripScopes!.includes('expenses:delete'))) &&
                            ' · ' + t('permissions.deletion')}
                          {((f.name === 'itinerary' &&
                            grant.allTripScopes!.includes('itinerary:attach')) ||
                            (f.name === 'expenses' &&
                              grant.allTripScopes!.includes('expenses:attach'))) &&
                            ' · ' + t('permissions.attachments')}
                          {f.name === 'itinerary' &&
                            grant.allTripScopes!.includes('itinerary:attachments:read') &&
                            ' · ' + t('permissions.ticketList')}
                          {f.name === 'itinerary' &&
                            grant.allTripScopes!.includes('itinerary:attachments:remove') &&
                            ' · ' + t('permissions.ticketRemoval')}
                          {f.name === 'itinerary' &&
                            grant.allTripScopes!.includes('itinerary:confirmation:write') &&
                            ' · ' + t('permissions.confirmation')}
                          {f.name === 'expenses' &&
                            grant.allTripScopes!.includes('expenses:draft') &&
                            grant.allTripScopes!.includes('expenses:read') &&
                            ' · ' + t('permissions.withHistory')}
                        </strong>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <ul className="divide-y">
                  {grant.trips.map((trip) => (
                    <li key={trip.tripId} className="py-2">
                      <div className="font-medium">
                        {names.get(trip.tripId) ?? t('unavailable')}
                      </div>
                      {grant.allTripScopes === undefined && names.has(trip.tripId) && (
                        <p className="text-sm text-muted-foreground">
                          {[
                            t('basic'),
                            ...trip.scopes
                              .filter((scope) => !requiresAdmin(scope) || adminIds.has(trip.tripId))
                              .map((scope) => t(scopeLabels[scope])),
                          ].join(' · ')}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              ),
            drafts: (
              <>
                {pending.filter((d) => !d.tripId).map(reviewLink)}
                <ul className="divide-y">{rows}</ul>
              </>
            ),
            editor: (
              <PermissionEditor
                draftRequirements={draftRequirements}
                allowed={grant.scope?.split(' ') ?? []}
                requestedUpgrade={
                  grant.upgrade
                    ? {
                        scopes: grant.upgrade.scopes,
                        until: grant.upgrade.until.toISOString(),
                        endpoint: oauth?.resource,
                      }
                    : undefined
                }
                initial={grant.allTripScopes}
                legacyDefaults={
                  grant.allTripScopes === undefined && grant.trips.length
                    ? tripScopes.filter(
                        (scope) =>
                          grant.scope?.split(' ').includes(scope) &&
                          grant.trips.every((trip) => trip.scopes.includes(scope))
                      )
                    : []
                }
                save={save.bind(null, grant._id, grant.permissionRevision ?? 0)}
              />
            ),
          };
        })}
      />
      {activity.length > 0 && (
        <section className="mt-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t('activity.title')}</h2>
            <Link
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
              href={ROUTES.ASSISTANT_HISTORY}
            >
              {t('activity.all')}
            </Link>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t('activity.hint')}</p>
          <ul className="mt-3 divide-y rounded-xl border bg-card px-4">
            {activity.map((item) => (
              <li key={item.key} className="py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {t('permissions.features.' + item.feature)} {item.date}
                  </span>
                  <span className="rounded-md bg-muted px-2 py-1 text-xs">
                    {t(item.direct ? 'activity.direct' : 'activity.reviewed')} ·{' '}
                    {t('activity.' + item.status)}
                  </span>
                </div>
                <p className="mt-1 break-words">
                  {records.find((g) => g._id === item.grantId)?.clientName} ·{' '}
                  {item.tripId
                    ? (names.get(item.tripId) ?? t('unavailable'))
                    : t('permissions.features.tripCreate')}
                </p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    <AssistantTime value={item.decidedAt.toISOString()} />
                  </span>
                  {item.status === 'applied' && item.tripId && names.has(item.tripId) && (
                    <Link
                      prefetch={false}
                      href={ROUTES.ASSISTANT_ACTIVITY(item.source, item.id, item.date)}
                      className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
                    >
                      {t(item.restoredAt ? 'activity.restored' : 'activity.detail')}
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </SettingsSubpage>
  );
}
