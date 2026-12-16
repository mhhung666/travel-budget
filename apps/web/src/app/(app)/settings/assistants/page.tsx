import { recentActivity } from '@/lib/mcp/activity';
import { headers } from 'next/headers';
import { PermissionEditor, type EditResult } from '@/components/settings/AssistantPermissions';
import { features, levelFor, ledgerLabels } from '@/lib/mcp/permissions';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { pendingTripDrafts } from '@/lib/mcp/tripDrafts';
import { pendingMemberDrafts } from '@/lib/mcp/memberDrafts';
import { pendingChecklistDrafts } from '@/lib/mcp/checklistDrafts';
import { pendingNoteDrafts } from '@/lib/mcp/noteDrafts';
import {
  type TripScope,
  tripScopes,
  requiresAcknowledgement,
  allTripAccess,
  requiresAdmin,
  scopeLabels,
} from '@/lib/mcp/access';
import { pendingLedgerDrafts } from '@/lib/mcp/ledgerDrafts';
import Link from 'next/link';
import { pendingItineraries } from '@/lib/mcp/itineraryDrafts';
import { pendingBudgetDrafts } from '@/lib/mcp/budgetDrafts';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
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
  const format = await getFormatter();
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
  const activity = await recentActivity(
    db,
    actorId,
    records.map((g) => g._id)
  );
  const ledgerPending = await pendingLedgerDrafts(
    db,
    actorId,
    grants
      .filter((g) =>
        g.trips.some(
          (t) => t.scopes.includes('expenses:draft') || t.scopes.includes('repayment:draft')
        )
      )
      .map((g) => g._id)
  );
  const tripPending = await pendingTripDrafts(
    db,
    actorId,
    grants
      .filter(
        (g) =>
          g.allTripScopes?.includes('trip-create:draft') ||
          g.trips.some((t) => adminIds.has(t.tripId) && t.scopes.includes('trip-settings:draft'))
      )
      .map((g) => g._id)
  );
  const memberPending = await pendingMemberDrafts(
    db,
    actorId,
    grants
      .filter((g) =>
        g.trips.some((t) => adminIds.has(t.tripId) && t.scopes.includes('members:draft'))
      )
      .map((g) => g._id)
  );
  const itineraryPending = await pendingItineraries(
    db,
    actorId,
    grants
      .filter((g) =>
        g.trips.some((t) => adminIds.has(t.tripId) && t.scopes.includes('itinerary:draft'))
      )
      .map((g) => g._id)
  );
  const pending = await pendingBudgetDrafts(
    db,
    actorId,
    grants
      .filter((g) => g.trips.some((trip) => trip.scopes.includes('budget:draft')))
      .map((g) => g._id)
  );
  const checklistPending = await pendingChecklistDrafts(
    db,
    actorId,
    grants
      .filter((g) => g.trips.some((trip) => trip.scopes.includes('checklists:draft')))
      .map((g) => g._id)
  );
  const notePending = await pendingNoteDrafts(
    db,
    actorId,
    grants
      .filter((g) => g.trips.some((trip) => trip.scopes.includes('notes:draft')))
      .map((g) => g._id)
  );
  const date = (value: Date) =>
    format.dateTime(value, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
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
      <p className="mb-5 text-sm leading-6 text-muted-foreground">{t('manage')}</p>
      <section className="mb-6 space-y-2 rounded-2xl border bg-muted/40 p-4 text-sm">
        <h2 className="font-semibold text-foreground">{t('transition.title')}</h2>
        <p className="leading-6 text-muted-foreground">{t('transition.body')}</p>
        {oauth ? (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs font-medium text-muted-foreground">
              {t('transition.endpointLabel')}
            </p>
            <p className="break-all rounded-lg border bg-background px-3 py-2 font-mono text-xs text-foreground">
              {oauth.resource}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">{t('transition.connectHint')}</p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t('transition.connectUnavailable')}</p>
        )}
      </section>
      <AssistantConnections
        connections={grants.map((grant) => {
          const create = grant.allTripScopes?.includes('trip-create:draft')
            ? tripPending.filter((d) => d.grantId === grant._id && d.kind === 'trip-create')
            : [];
          const draftRequirements: TripScope[][] = create.map(() => ['trip-create:draft']);
          const rows = grant.trips.map((trip) => {
            const matches = (d: { grantId: string; tripId: string }) =>
              d.grantId === grant._id && d.tripId === trip.tripId;
            const links: {
              required: TripScope[];
              id: string;
              href: string;
              title: string;
              createdAt: Date;
            }[] = [];
            if (names.has(trip.tripId)) {
              if (trip.scopes.includes('trip-settings:draft') && adminIds.has(trip.tripId))
                for (const d of tripPending)
                  if (
                    d.grantId === grant._id &&
                    d.tripId === trip.tripId &&
                    d.kind === 'trip-settings'
                  )
                    links.push({
                      id: d._id,
                      required: ['trip-settings:draft'],
                      href: ROUTES.TRIP_DRAFT(d._id),
                      title: t('trip.reviewUpdate'),
                      createdAt: d.createdAt,
                    });
              if (trip.scopes.includes('budget:draft'))
                for (const d of pending.filter(matches))
                  links.push({
                    id: d._id,
                    required: ['budget:draft'],
                    href: ROUTES.BUDGET_DRAFT(d._id),
                    title: t('review'),
                    createdAt: d.createdAt,
                  });
              if (trip.scopes.includes('itinerary:draft') && adminIds.has(trip.tripId))
                for (const d of itineraryPending.filter(matches)) {
                  const needed = d.requiredScopes ?? (d.requiredScope ? [d.requiredScope] : []);
                  if (needed.some((s) => !trip.scopes.includes(s))) continue;
                  links.push({
                    id: d._id,
                    required: ['itinerary:draft', ...needed],
                    href: ROUTES.ITINERARY_DRAFT(d._id),
                    title: t('reviewItinerary'),
                    createdAt: d.createdAt,
                  });
                }
              if (trip.scopes.includes('members:draft') && adminIds.has(trip.tripId))
                for (const d of memberPending.filter(matches))
                  links.push({
                    id: d._id,
                    required: ['members:draft'],
                    href: ROUTES.MEMBER_DRAFT(d._id),
                    title: t(
                      d.proposal && 'memberId' in d.proposal ? 'reviewRename' : 'reviewVirtual'
                    ),
                    createdAt: d.createdAt,
                  });
              if (trip.scopes.includes('checklists:draft'))
                for (const d of checklistPending.filter(matches))
                  links.push({
                    id: d._id,
                    required: ['checklists:draft'],
                    href: ROUTES.CHECKLIST_DRAFT(d._id),
                    title: t(
                      d.proposal && 'checklistId' in d.proposal
                        ? 'checklist.reviewUpdate'
                        : 'checklist.reviewCreate'
                    ),
                    createdAt: d.createdAt,
                  });
              if (trip.scopes.includes('notes:draft'))
                for (const d of notePending.filter(matches))
                  links.push({
                    id: d._id,
                    required: ['notes:draft'],
                    href: ROUTES.NOTE_DRAFT(d._id),
                    title: t(
                      d.proposal && 'noteId' in d.proposal
                        ? 'note.reviewUpdate'
                        : 'note.reviewCreate'
                    ),
                    createdAt: d.createdAt,
                  });
              for (const d of ledgerPending.filter(matches)) {
                const needed = d.requiredScopes ?? (d.requiredScope ? [d.requiredScope] : []);
                if (
                  trip.scopes.includes(`${d.kind}:draft`) &&
                  needed.every((s) => trip.scopes.includes(s))
                )
                  links.push({
                    id: d._id,
                    required: [`${d.kind}:draft`, ...needed],
                    href: ROUTES.LEDGER_DRAFT(d._id),
                    title: t(ledgerLabels(d.kind, needed.length ? needed : d.requiredScope).review),
                    createdAt: d.createdAt,
                  });
              }
            }

            if (!links.length) return null;
            draftRequirements.push(...links.map((link) => link.required));
            return (
              <li key={trip.tripId} className="break-words py-3">
                <div className="font-medium">{names.get(trip.tripId) ?? t('unavailable')}</div>
                {links
                  .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                  .map((link) => (
                    <Link
                      key={link.id}
                      href={link.href}
                      prefetch={false}
                      className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 text-sm font-medium text-primary hover:underline"
                    >
                      {link.title}
                      <span className="text-xs font-normal">{date(link.createdAt)}</span>
                    </Link>
                  ))}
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
            lastUsed: grant.lastUsedAt
              ? t('lastUsed', { date: date(grant.lastUsedAt) })
              : t('unused'),
            expires: t('expires', { date: date(grant.expiresAt) }),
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
                {create.map((d) => (
                  <Link
                    key={d._id}
                    href={ROUTES.TRIP_DRAFT(d._id)}
                    prefetch={false}
                    className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 text-sm font-medium text-primary hover:underline"
                  >
                    {t('trip.reviewCreate')}
                    <span className="text-xs font-normal">{date(d.createdAt)}</span>
                  </Link>
                ))}

                <ul className="divide-y">{rows}</ul>
              </>
            ),
            editor: (
              <PermissionEditor
                draftRequirements={draftRequirements}
                allowed={grant.scope?.split(' ') ?? []}
                requestedUpgrade={
                  grant.upgrade
                    ? { scopes: grant.upgrade.scopes, until: date(grant.upgrade.until) }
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
                  <time
                    dateTime={item.decidedAt.toISOString()}
                    className="text-xs text-muted-foreground"
                  >
                    {date(item.decidedAt)}
                  </time>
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
