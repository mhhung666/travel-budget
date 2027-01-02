import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect, RedirectType } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { AssistantTime } from '@/components/settings/AssistantTime';
import { DraftBackLink } from '@/components/settings/DraftBackLink';
import { CalendarDays } from 'lucide-react';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { decideItinerary, itineraryReview, itineraryDraftId } from '@/lib/mcp/itineraryDrafts';
import { RouteWarnings } from '@/components/map/RouteWarnings';
import { BatchReview } from './BatchReview';
import { DayReview, type Feedback } from './DayReview';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function ItineraryReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { id } = await params;
  if (!itineraryDraftId.safeParse(id).success) notFound();
  const path = ROUTES.ITINERARY_DRAFT(id);
  const reviewUrl = (await searchParams).from === 'trip' ? path + '?from=trip' : path;
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(reviewUrl));
  const t = await getTranslations('assistants');
  const db = (await dbConnect()).connection.db!;
  const review = await itineraryReview(db, session.userId, id);
  if (!review)
    return (
      <main className="mx-auto max-w-xl p-6">
        <p role="alert" className="mb-4">
          {t('missingDraft')}
        </p>
        <Link href={ROUTES.SETTINGS_ASSISTANTS} className="text-primary underline">
          {t('title')}
        </Link>
      </main>
    );
  const { tripId, operationId } = review;
  const singleDecision = review.days.length === 1;
  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
      <DraftBackLink tripId={review.tripId} />
      <div className="my-3 flex items-center gap-2 text-sm font-semibold text-primary">
        <CalendarDays className="size-5" aria-hidden="true" />
        {t('reviewItinerary')}
      </div>
      <h1 className="break-words text-2xl font-bold">{review.tripName}</h1>
      <p className="mt-1 break-words text-sm text-muted-foreground">
        {t('by', { name: review.clientName })}
      </p>
      <p className="mt-4 text-sm leading-6">
        {t(review.days[0]?.proposal.kind === 'batch' ? 'reviewBatch' : 'reviewDays')}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        <AssistantTime value={review.expiresAt.toISOString()} label="expires" />
      </p>
      {review.days.map((row) => {
        const identity = { actorId: session.userId, tripId, id, operationId, date: row.date };
        async function decide(_prior: Feedback, form: FormData): Promise<Feedback> {
          'use server';
          const config = oauthConfig();
          const viewer = await getSession();
          if (
            !config ||
            !viewer ||
            viewer.userId !== identity.actorId ||
            (await headers()).get('origin') !== config.issuer
          )
            return 'missingDraft';
          const db = (await dbConnect()).connection.db!;
          try {
            const result = await decideItinerary(db, identity, form);
            if (result === 'routeInvalid') return 'routeInvalid';
            if (result === 'invalid') return 'invalidDay';
            if (result === 'overlap') return 'overlap';
          } catch {
            try {
              const latest = await itineraryReview(db, identity.actorId, identity.id);
              if (!latest) return 'missingDraft';
              if (latest.days.find((d) => d.date === identity.date)?.status === 'pending')
                return 'unknown';
            } catch {
              return 'unknown';
            }
          }
          revalidatePath(ROUTES.TRIP_DETAIL(identity.tripId));
          revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
          revalidatePath(path);
          // Show the saved result without leaving the submitted form pending.
          // Multi-day reviews stay in place to preserve the other unsaved edits.
          if (singleDecision) redirect(reviewUrl, RedirectType.replace);
          return null;
        }
        return (
          <section key={row.date} className="mt-5 rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
            <h2 className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              {row.proposal.kind === 'batch' ? (
                <span>{t('batchDays', { count: row.proposal.edits.length })}</span>
              ) : (
                <time dateTime={row.date}>{row.date}</time>
              )}
              <span className="rounded-lg bg-primary/5 px-3 py-1 text-sm text-primary">
                {t(row.proposal.kind)}
              </span>
            </h2>
            {row.status === 'pending' && row.routeIssues?.length > 0 && (
              <div className="mt-3">
                <RouteWarnings issues={row.routeIssues} />
              </div>
            )}
            {row.status === 'pending' ? (
              row.proposal.kind === 'batch' ? (
                <BatchReview
                  {...row.proposal}
                  invalidArea={row.invalidArea}
                  places={review.places}
                  attachments={review.attachments}
                  overlap={row.overlap}
                  decide={decide}
                />
              ) : (
                <DayReview
                  proposal={row.proposal}
                  places={review.places}
                  original={row.original}
                  attachments={review.attachments}
                  overlap={row.overlap}
                  decide={decide}
                />
              )
            ) : (
              <p role="status" className="mt-3 rounded-xl bg-muted p-3 text-sm">
                {t((row.proposal.kind === 'batch' ? 'batchResult.' : 'dayResult.') + row.status)}
              </p>
            )}
          </section>
        );
      })}
      <Link
        href={ROUTES.TRIP_DETAIL(tripId)}
        className="mt-4 inline-flex min-h-11 items-center text-primary hover:underline"
      >
        {t('viewTrip')}
      </Link>
    </main>
  );
}
