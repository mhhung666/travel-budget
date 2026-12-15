import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ArrowLeft, CheckSquare } from 'lucide-react';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { checklistReview, decideChecklist } from '@/lib/mcp/checklistDrafts';
import { checklistDraftId } from '@/lib/mcp/checklistProposal';
import { ChecklistReviewForm, type ReviewFeedback } from './ChecklistReviewForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

export default async function ChecklistDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!checklistDraftId.safeParse(id).success) notFound();
  const path = ROUTES.CHECKLIST_DRAFT(id);
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(path));
  const t = await getTranslations('assistants');
  const format = await getFormatter();
  const db = (await dbConnect()).connection.db!;
  const review = await checklistReview(db, session.userId, id);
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
      const result = await decideChecklist(db, identity, data);
      if (result === 'invalid') return 'checklist.invalid';
    } catch {
      try {
        const current = await checklistReview(db, identity.actorId, identity.id);
        if (!current) return 'missingDraft';
        if (current.status === 'pending') return 'unknown';
      } catch {
        return 'unknown';
      }
    }
    revalidatePath(ROUTES.TRIP_CHECKLISTS(identity.tripId));
    revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
    revalidatePath(ROUTES.CHECKLIST_DRAFT(identity.id));
    return null;
  }

  const isUpdate = 'checklistId' in review.proposal;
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
          <CheckSquare className="size-5" aria-hidden="true" />
          {t(isUpdate ? 'checklist.reviewUpdate' : 'checklist.reviewCreate')}
        </div>
        <h1 className="break-words text-2xl font-bold">{review.tripName}</h1>
        <p className="mt-1 break-words text-sm text-muted-foreground">
          {t('by', { name: review.clientName })}
        </p>
        {pending ? (
          <>
            <p className="mt-4 text-sm leading-6">
              {t(isUpdate ? 'checklist.updateHint' : 'checklist.createHint')}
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
            <ChecklistReviewForm
              key={id}
              proposal={review.proposal}
              before={review.before}
              kind={review.kind}
              memberNames={review.memberNames}
              decide={decide}
            />
          </>
        ) : (
          <div className="mt-5 space-y-4">
            <p role="status" className="rounded-xl bg-muted p-4">
              {t('checklist.result.' + review.status)}
            </p>
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
              href={ROUTES.TRIP_CHECKLISTS(review.tripId)}
            >
              {t('viewTrip')}
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
