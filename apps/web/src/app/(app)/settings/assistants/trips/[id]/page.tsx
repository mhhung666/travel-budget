import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ArrowLeft, MapPin } from 'lucide-react';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { tripDraftId, tripReview, decideTrip } from '@/lib/mcp/tripDrafts';
import { TripReviewForm, type ReviewFeedback } from './TripReviewForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

export default async function TripDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!tripDraftId.safeParse(id).success) notFound();
  const path = ROUTES.TRIP_DRAFT(id);
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(path));
  const t = await getTranslations('assistants');
  const format = await getFormatter();
  const db = (await dbConnect()).connection.db!;
  const review = await tripReview(db, session.userId, id);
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
  // The encrypted server action binds the exact proposal and owner displayed on this page.
  const identity = {
    actorId: session.userId,
    id,
    operationId: review.operationId,
  };
  async function decide(_previous: ReviewFeedback, data: FormData): Promise<ReviewFeedback> {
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
      const result = await decideTrip(db, identity, data);
      if (result === 'invalid') return 'trip.invalid';
      if (result.tripId) {
        revalidatePath(ROUTES.TRIP_DETAIL(result.tripId));
        revalidatePath(ROUTES.TRIP_SETTINGS(result.tripId));
      }
    } catch {
      // A lost response can follow a successful commit. Read its atomic outcome before allowing a retry.
      try {
        const current = await tripReview(db, identity.actorId, identity.id);
        if (!current) return 'missingDraft';
        if (current.status === 'pending') return 'unknown';
      } catch {
        return 'unknown';
      }
    }
    revalidatePath(ROUTES.TRIPS);
    revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
    revalidatePath(ROUTES.TRIP_DRAFT(identity.id));
    return null;
  }
  const pending = review.status === 'pending';
  return (
    <main className="mx-auto max-w-xl px-4 py-6 sm:py-10">
      <Link
        href={ROUTES.SETTINGS_ASSISTANTS}
        className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('title')}
      </Link>
      <section className="mt-3 rounded-2xl border bg-card p-5 shadow-sm sm:p-7">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
          <MapPin className="size-5" aria-hidden="true" />
          {t(review.before ? 'trip.reviewUpdate' : 'trip.reviewCreate')}
        </div>
        <h1 className="break-words text-2xl font-bold">
          {review.before?.name ?? review.next.name}
        </h1>
        <p className="mt-1 break-words text-sm text-muted-foreground">
          {t('by', { name: review.clientName })}
        </p>
        {pending ? (
          <>
            <p className="mt-4 text-sm leading-6">
              {t(review.before ? 'trip.updateHint' : 'trip.createHint')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('expires', {
                date:
                  format.dateTime(review.expiresAt, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'UTC',
                  }) + ' UTC',
              })}
            </p>
            <TripReviewForm
              key={id}
              before={review.before}
              next={review.next}
              keys={review.keys}
              baseCurrency={review.baseCurrency}
              decide={decide}
            />
          </>
        ) : (
          <div className="mt-5 space-y-4">
            <p role="status" className="rounded-xl bg-muted p-4">
              {t('trip.' + review.status)}
            </p>
            {review.tripId && (
              <Link
                className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
                href={ROUTES.TRIP_DETAIL(review.tripId)}
              >
                {t('viewTrip')}
              </Link>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
