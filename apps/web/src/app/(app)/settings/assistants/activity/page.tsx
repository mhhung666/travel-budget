import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { activitySummaries } from '@/lib/mcp/activitySummaries';
import { AssistantActivitySummary } from '@/components/settings/AssistantActivitySummary';
import { AssistantTime } from '@/components/settings/AssistantTime';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { activityFeatures, pageSize, recentActivity } from '@/lib/mcp/activity';
import { connections, memberTrips } from '@/lib/mcp/oauth/grants';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

type Params = Record<string, string | string[] | undefined>;
export default async function History({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN);
  const { userId: actor } = session;
  const db = (await dbConnect()).connection.db!;
  const t = await getTranslations('assistants');
  const params = await searchParams;
  const records = await connections(db, actor, session.authVersion ?? 0);
  const trips = await memberTrips(
    db,
    actor,
    records.some((g) => g.allTripScopes !== undefined)
      ? undefined
      : [...new Set(records.flatMap((g) => g.trips.map((r) => r.tripId)))]
  );
  const names = new Map(trips.map((trip) => [trip.id, trip.name]));
  const grant = records.find((g) => g._id === params.grant)?._id;
  const tripId = trips.find((trip) => trip.id === params.trip)?.id;
  const feature = activityFeatures.find((f) => f === params.feature);
  const page =
    typeof params.page === 'string' && /^[1-9]\d{0,2}$/.test(params.page) ? Number(params.page) : 1;
  const invalid =
    (params.grant && !grant) || (params.trip && !tripId) || (params.feature && !feature);
  const rows = invalid
    ? []
    : await recentActivity(db, actor, grant ? [grant] : records.map((g) => g._id), {
        tripId,
        feature,
        page,
      });
  const summaries = await activitySummaries(db, actor, records, trips, rows);
  const link = (n: number) => ({
    pathname: ROUTES.ASSISTANT_HISTORY,
    query: { grant, trip: tripId, feature, page: n },
  });
  const select =
    'mt-1 min-h-11 w-full rounded-lg border bg-background px-2 text-base text-foreground';
  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10 [overflow-wrap:anywhere]">
      <Link
        href={ROUTES.SETTINGS_ASSISTANTS}
        className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <h1 className="mt-3 text-2xl font-bold">{t('activity.all')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('activity.retention')}</p>
      <form className="my-5 grid grid-cols-1 gap-3 rounded-2xl border bg-card p-4 text-sm sm:grid-cols-3">
        <label className="min-w-0">
          {t('activity.assistant')}
          <select name="grant" defaultValue={grant ?? ''} className={select}>
            <option value="">{t('activity.any')}</option>
            {records.map((g) => (
              <option key={g._id} value={g._id}>
                {g.clientName}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          {t('activity.trip')}
          <select name="trip" defaultValue={tripId ?? ''} className={select}>
            <option value="">{t('activity.any')}</option>
            {trips.map((trip) => (
              <option key={trip.id} value={trip.id}>
                {trip.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          {t('activity.feature')}
          <select name="feature" defaultValue={feature ?? ''} className={select}>
            <option value="">{t('activity.any')}</option>
            {activityFeatures.map((f) => (
              <option key={f} value={f}>
                {t('permissions.features.' + f)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 sm:col-span-3">
          <Link
            href={ROUTES.ASSISTANT_HISTORY}
            className="inline-flex min-h-11 items-center underline"
          >
            {t('activity.reset')}
          </Link>
          <Button className="h-auto min-h-11 max-w-full whitespace-normal" type="submit">
            {t('activity.filter')}
          </Button>
        </div>
      </form>
      {!rows.length && (
        <p role="status" className="rounded-xl bg-muted p-5 text-center text-sm">
          {t('activity.empty')}
        </p>
      )}
      <ul className="divide-y">
        {rows.slice(0, pageSize).map((row) => {
          const available = row.tripId && names.has(row.tripId) && row.status === 'applied';
          const body = (
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  {t('permissions.features.' + row.feature)} {row.date}
                </span>
                <span className="rounded-md bg-muted px-2 py-1 text-xs">
                  {t(row.direct ? 'activity.direct' : 'activity.reviewed')} ·{' '}
                  {t('activity.' + row.status)}
                </span>
              </div>
              <AssistantActivitySummary summary={summaries.get(row.key)} />
              <p className="mt-1 break-words text-sm">
                {records.find((g) => g._id === row.grantId)?.clientName} ·{' '}
                {row.tripId
                  ? (names.get(row.tripId) ?? t('unavailable'))
                  : t('permissions.features.tripCreate')}
              </p>
              <span className="text-xs text-muted-foreground">
                <AssistantTime value={row.decidedAt.toISOString()} />
              </span>
              {row.restoredAt && (
                <p className="mt-1 text-xs text-primary">
                  {t('activity.restored')} · <AssistantTime value={row.restoredAt.toISOString()} />
                </p>
              )}
            </div>
          );
          return (
            <li key={row.key}>
              {available ? (
                <Link
                  prefetch={false}
                  className="flex items-center gap-3 rounded-lg p-3 hover:bg-muted/50"
                  href={ROUTES.ASSISTANT_ACTIVITY(row.source, row.id, row.date)}
                >
                  {body}
                  <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                </Link>
              ) : (
                <div className="p-3">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      <nav className="mt-4 flex justify-between text-sm text-primary">
        {page > 1 && (
          <Link className="py-3 underline" href={link(page - 1)}>
            {t('activity.prev')}
          </Link>
        )}
        {rows.length > pageSize && page < 999 && (
          <Link className="ml-auto py-3 underline" href={link(page + 1)}>
            {t('activity.next')}
          </Link>
        )}
      </nav>
    </main>
  );
}
