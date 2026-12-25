import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { expenseCategories } from '@travel-budget/contracts';
import { AssistantTime } from '@/components/settings/AssistantTime';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { activityDetail, undoActivity } from '@/lib/mcp/activityDetail';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { TripWriteError } from '@/lib/tripWriteTransaction';
import { UndoForm, type Feedback } from './UndoForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

type Props = {
  params: Promise<{ source: string; id: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
};
export default async function Activity({ params, searchParams }: Props) {
  const viewer = await getSession();
  if (!viewer) redirect(ROUTES.LOGIN);
  const actorId = viewer.userId;
  const authVersion = viewer.authVersion ?? 0;
  const { source, id } = await params;
  const { date } = await searchParams;
  const target = { source, id, date };
  const db = (await dbConnect()).connection.db!;
  const detail = await activityDetail(db, actorId, target);
  const t = await getTranslations('assistants');
  const activityType = await getTranslations('itinerary.activities.types');
  const travel = await getTranslations('travelTime');
  const estimate = (duration: import('@travel-budget/contracts').TravelTime) =>
    ' · ' + travel(duration.mode) + ' ' + travel('minutes', { minutes: duration.minutes });
  const category = await getTranslations('category');
  const format = await getFormatter();
  const back = (
    <Link
      href={ROUTES.ASSISTANT_HISTORY}
      className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:underline"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('activity.all')}
    </Link>
  );
  if (!detail)
    return (
      <main className="mx-auto max-w-xl px-4 py-6 [overflow-wrap:anywhere]">
        {back}
        <p role="alert" className="mt-4">
          {t('activity.denied')}
        </p>
      </main>
    );
  const { tripId } = detail;
  const path = ROUTES.ASSISTANT_ACTIVITY(source, id);
  async function undo(): Promise<Feedback> {
    'use server';
    const config = oauthConfig();
    const session = await getSession();
    if (
      !config ||
      !session ||
      session.userId !== actorId ||
      (session.authVersion ?? 0) !== authVersion ||
      (await headers()).get('origin') !== config.issuer
    )
      return 'denied';
    const db = (await dbConnect()).connection.db!;
    try {
      await undoActivity(db, actorId, target);
    } catch (error) {
      try {
        const latest = await activityDetail(db, actorId, target);
        if (!latest) return 'denied';
        if (!latest.restoredAt) {
          if (error instanceof TripWriteError) {
            if (error.code === 'CONFLICT') return 'changed';
            if (error.code === 'VALIDATION_ERROR') return 'incomplete';
            return 'denied';
          }
          return 'unknown';
        }
      } catch {
        return 'unknown';
      }
    }
    for (const url of [
      path,
      ROUTES.ASSISTANT_HISTORY,
      ROUTES.SETTINGS_ASSISTANTS,
      ROUTES.TRIP_DETAIL(tripId),
      ROUTES.TRIP_SETTLEMENT(tripId),
      ROUTES.TRIPS,
    ])
      revalidatePath(url);
    return 'restored';
  }
  const categoryName = (label: string) =>
    expenseCategories.some((c) => c === label) ? category(label) : label;
  return (
    <main className="mx-auto max-w-xl px-4 py-6 [overflow-wrap:anywhere] sm:py-10">
      {back}
      <h1 className="mt-3 text-2xl font-bold">
        {t('permissions.features.' + detail.feature)} {date}
      </h1>
      <p className="mt-2 break-words">
        {detail.tripName} · {detail.clientName}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {t(detail.direct ? 'activity.direct' : 'activity.reviewed')} ·{' '}
        <AssistantTime value={detail.decidedAt.toISOString()} />
      </p>
      {detail.changes.length ? (
        <section className="mt-5 divide-y overflow-hidden rounded-2xl border bg-card">
          <div
            aria-hidden
            className="hidden grid-cols-2 gap-8 bg-muted/60 px-4 py-3 text-sm font-medium sm:grid"
          >
            <span>{t('activity.before')}</span>
            <span>{t('activity.after')}</span>
          </div>
          {detail.changes.map(
            (
              {
                field,
                before,
                after,
                label,
                unit,
                beforeType,
                afterType,
                beforeTravelTime,
                afterTravelTime,
                summaryOnly,
              },
              i
            ) => {
              const render = (value: string | number | null) =>
                value === null || value === ''
                  ? '—'
                  : typeof value === 'number'
                    ? (unit ? unit + ' ' : '') +
                      format.number(value, { maximumFractionDigits: field === 'rate' ? 12 : 2 })
                    : field === 'category'
                      ? categoryName(value)
                      : value;
              return (
                <div key={i} className="px-4 py-4">
                  <h2 className="[overflow-wrap:anywhere] text-sm font-medium">
                    {t('activity.fields.' + field)}
                    {label
                      ? ' · ' + (field === 'categoryBudget' ? categoryName(label) : label)
                      : ''}
                  </h2>
                  {!summaryOnly && (
                    <dl className="mt-2 grid gap-2 text-sm tabular-nums sm:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] sm:items-center">
                      <div
                        className={before == null || before === '' ? 'hidden sm:block' : undefined}
                      >
                        <dt className="text-xs text-muted-foreground sm:sr-only">
                          {t('activity.before')}
                        </dt>
                        <dd className="whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
                          {render(before)}
                          {beforeType && ' · ' + activityType(beforeType)}
                          {beforeTravelTime && estimate(beforeTravelTime)}
                        </dd>
                      </div>
                      <ArrowRight
                        aria-hidden
                        className="hidden size-4 text-muted-foreground sm:block"
                      />
                      <div>
                        <dt className="text-xs text-muted-foreground sm:sr-only">
                          {t('activity.after')}
                        </dt>
                        <dd className="font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">
                          {render(after)}
                          {afterType && ' · ' + activityType(afterType)}
                          {afterTravelTime && estimate(afterTravelTime)}
                        </dd>
                      </div>
                    </dl>
                  )}
                </div>
              );
            }
          )}
        </section>
      ) : (
        <p className="mt-5 rounded-xl bg-muted p-4 text-sm">{t('activity.noDetails')}</p>
      )}
      {detail.restoredAt ? (
        <p role="status" className="mt-5 flex items-center gap-2 text-sm font-medium">
          <CheckCircle2 className="size-4" />
          {t('activity.restored')} · <AssistantTime value={detail.restoredAt.toISOString()} />
        </p>
      ) : detail.canUndo ? (
        <UndoForm undo={undo} />
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          {t(
            detail.undoBlockedReason === 'incomplete' ? 'activity.incomplete' : 'activity.readOnly'
          )}
        </p>
      )}
      <Link
        href={ROUTES.TRIP_DETAIL(tripId)}
        className="mt-4 inline-flex min-h-11 items-center text-primary underline"
      >
        {t('viewTrip')}
      </Link>
    </main>
  );
}
