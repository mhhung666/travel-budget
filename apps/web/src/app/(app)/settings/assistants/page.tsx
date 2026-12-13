import { pendingMemberDrafts } from '@/lib/mcp/memberDrafts';
import { requiresAdmin, scopeLabels } from '@/lib/mcp/access';
import { pendingLedgerDrafts } from '@/lib/mcp/ledgerDrafts';
import Link from 'next/link';
import { pendingItineraries } from '@/lib/mcp/itineraryDrafts';
import { pendingBudgetDrafts } from '@/lib/mcp/budgetDrafts';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Unplug } from 'lucide-react';
import { SettingsSubpage } from '@/components/settings/SettingsSubpage';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { connections, memberTrips, revokeGrant } from '@/lib/mcp/oauth/grants';

export const dynamic = 'force-dynamic';
export default async function Assistants() {
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN);
  const t = await getTranslations('assistants');
  const format = await getFormatter();
  const actorId = session.userId;
  const db = (await dbConnect()).connection.db!;
  const grants = await connections(db, actorId, session.authVersion ?? 0);
  const ids = [...new Set(grants.flatMap((grant) => grant.trips.map((trip) => trip.tripId)))];
  const memberships = ids.length ? await memberTrips(db, actorId, ids) : [];
  const names = new Map(memberships.map((t) => [t.id, t.name]));
  const adminIds = new Set(memberships.filter((t) => t.isAdmin).map((t) => t.id));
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
  const date = (value: Date) =>
    format.dateTime(value, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
  async function revoke(id: string) {
    'use server';
    const viewer = await getSession();
    if (!viewer || viewer.userId !== actorId) redirect(ROUTES.SETTINGS);
    await revokeGrant((await dbConnect()).connection.db!, viewer.userId, id);
    revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
  }
  return (
    <SettingsSubpage title={t('title')}>
      <p className="mb-5 text-sm leading-6 text-muted-foreground">{t('manage')}</p>
      {!grants.length && (
        <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          <Unplug aria-hidden="true" className="mx-auto mb-3 size-6" />
          {t('empty')}
        </div>
      )}
      {grants.map((grant) => (
        <article key={grant._id} className="mb-4 rounded-xl border bg-card p-5">
          <h2 className="break-words text-lg font-semibold">{grant.clientName}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t('expires', { date: date(grant.expiresAt) })}
          </p>
          <p className="text-sm text-muted-foreground">
            {grant.lastUsedAt ? t('lastUsed', { date: date(grant.lastUsedAt) }) : t('unused')}
          </p>
          <ul className="my-4 divide-y border-y">
            {grant.trips.map((trip) => (
              <li key={trip.tripId} className="break-words py-3">
                <div className="font-medium">{names.get(trip.tripId) ?? t('unavailable')}</div>
                {names.has(trip.tripId) && (
                  <p className="text-sm text-muted-foreground">
                    {[
                      t('basic'),
                      ...trip.scopes
                        .filter((scope) => !requiresAdmin(scope) || adminIds.has(trip.tripId))
                        .map((scope) => t(scopeLabels[scope])),
                    ].join(' · ')}
                  </p>
                )}
                {names.has(trip.tripId) &&
                  trip.scopes.includes('budget:draft') &&
                  pending
                    .filter((d) => d.grantId === grant._id && d.tripId === trip.tripId)
                    .map((d) => (
                      <Link
                        key={d._id}
                        href={ROUTES.BUDGET_DRAFT(d._id)}
                        prefetch={false}
                        className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 text-sm font-medium text-primary hover:underline"
                      >
                        {t('review')}
                        <span className="text-xs font-normal">{date(d.createdAt)}</span>
                      </Link>
                    ))}
                {names.has(trip.tripId) &&
                  ledgerPending
                    .filter(
                      (d) =>
                        d.grantId === grant._id &&
                        d.tripId === trip.tripId &&
                        trip.scopes.includes(`${d.kind}:draft`)
                    )
                    .map((d) => (
                      <Link
                        key={d._id}
                        href={ROUTES.LEDGER_DRAFT(d._id)}
                        prefetch={false}
                        className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 text-sm font-medium text-primary hover:underline"
                      >
                        {t(d.kind === 'expenses' ? 'reviewExpense' : 'reviewRepayment')}
                        <span className="text-xs font-normal">{date(d.createdAt)}</span>
                      </Link>
                    ))}
                {adminIds.has(trip.tripId) &&
                  trip.scopes.includes('itinerary:draft') &&
                  itineraryPending
                    .filter((d) => d.grantId === grant._id && d.tripId === trip.tripId)
                    .map((d) => (
                      <Link
                        key={d._id}
                        href={ROUTES.ITINERARY_DRAFT(d._id)}
                        prefetch={false}
                        className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 text-sm font-medium text-primary hover:underline"
                      >
                        {t('reviewItinerary')}
                        <span className="text-xs font-normal">{date(d.createdAt)}</span>
                      </Link>
                    ))}
                {adminIds.has(trip.tripId) &&
                  trip.scopes.includes('members:draft') &&
                  memberPending
                    .filter((d) => d.grantId === grant._id && d.tripId === trip.tripId)
                    .map((d) => (
                      <Link
                        key={d._id}
                        href={ROUTES.MEMBER_DRAFT(d._id)}
                        prefetch={false}
                        className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 text-sm font-medium text-primary hover:underline"
                      >
                        {t(
                          d.proposal && 'memberId' in d.proposal ? 'reviewRename' : 'reviewVirtual'
                        )}
                        <span className="text-xs font-normal">{date(d.createdAt)}</span>
                      </Link>
                    ))}
              </li>
            ))}
          </ul>
          <form action={revoke.bind(null, grant._id)}>
            <Button type="submit" variant="outline" className="text-destructive">
              {t('revoke')}
            </Button>
          </form>
        </article>
      ))}
    </SettingsSubpage>
  );
}
