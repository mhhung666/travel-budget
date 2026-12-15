import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ArrowLeft, StickyNote } from 'lucide-react';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { decideNote, noteReview } from '@/lib/mcp/noteDrafts';
import { noteDraftId } from '@/lib/mcp/noteProposal';
import { NoteReviewForm, type ReviewFeedback } from './NoteReviewForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

export default async function NoteDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!noteDraftId.safeParse(id).success) notFound();
  const path = ROUTES.NOTE_DRAFT(id);
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(path));
  const t = await getTranslations('assistants');
  const format = await getFormatter();
  const db = (await dbConnect()).connection.db!;
  const review = await noteReview(db, session.userId, id);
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

  const identity = {
    actorId: session.userId,
    id,
    operationId: review.operationId,
    tripId: review.tripId,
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
      const result = await decideNote(db, identity, data);
      if (result === 'invalid') return 'note.invalid';
    } catch {
      try {
        const current = await noteReview(db, identity.actorId, identity.id);
        if (!current) return 'missingDraft';
        if (current.status === 'pending') return 'unknown';
      } catch {
        return 'unknown';
      }
    }
    revalidatePath(ROUTES.TRIP_NOTES(identity.tripId));
    revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
    revalidatePath(ROUTES.NOTE_DRAFT(identity.id));
    return null;
  }

  const isUpdate = 'noteId' in review.proposal;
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
          <StickyNote className="size-5" aria-hidden="true" />
          {t(isUpdate ? 'note.reviewUpdate' : 'note.reviewCreate')}
        </div>
        <h1 className="break-words text-2xl font-bold">{review.tripName}</h1>
        <p className="mt-1 break-words text-sm text-muted-foreground">
          {t('by', { name: review.clientName })}
        </p>
        {pending ? (
          <>
            <p className="mt-4 text-sm leading-6">
              {t(isUpdate ? 'note.updateHint' : 'note.createHint')}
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
            <NoteReviewForm
              key={id}
              proposal={review.proposal}
              before={review.before}
              decide={decide}
            />
          </>
        ) : (
          <div className="mt-5 space-y-4">
            <p role="status" className="rounded-xl bg-muted p-4">
              {t('note.result.' + review.status)}
            </p>
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
              href={ROUTES.TRIP_NOTES(review.tripId)}
            >
              {t('viewTrip')}
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
