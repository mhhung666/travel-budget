import { after } from 'next/server';
import { ledgerDraftId } from '@/lib/mcp/ledgerProposal';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ArrowLeft, Wallet } from 'lucide-react';
import { ROUTES } from '@/constants/routes';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { oauthConfig } from '@/lib/mcp/oauth/config';
import { ledgerReview, decideLedger } from '@/lib/mcp/ledgerDrafts';
import { ledgerLabels } from '@/lib/mcp/permissions';
import {
  splitReplacement,
  expenseScope,
  expenseScopes,
  proposalActivity,
  proposalItineraryDayIds,
} from '@/lib/mcp/expenseChanges';
import { DraftAttachmentList } from '@/components/settings/DraftAttachmentList';
import { ExpenseChangeForm } from './ExpenseChangeForm';
import { LedgerReviewForm, type ReviewFeedback } from './LedgerReviewForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

export default async function LedgerDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ledgerDraftId.safeParse(id).success) notFound();
  const path = ROUTES.LEDGER_DRAFT(id);
  const session = await getSession();
  if (!session) redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(path));
  const t = await getTranslations('assistants');
  const format = await getFormatter();
  const db = (await dbConnect()).connection.db!;
  const review = await ledgerReview(db, session.userId, id);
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
      const result = await decideLedger(db, identity, data, after);
      if (result === 'invalid') return 'invalidLedger';
    } catch {
      // A lost response can follow a successful commit. Read its atomic outcome before allowing a retry.
      try {
        const current = await ledgerReview(db, identity.actorId, identity.id);
        if (!current) return 'missingDraft';
        if (current.status === 'pending') return 'unknown';
      } catch {
        return 'unknown';
      }
    }
    revalidatePath(ROUTES.TRIP_DETAIL(identity.tripId));
    revalidatePath(ROUTES.TRIP_SETTLEMENT(identity.tripId));
    revalidatePath(ROUTES.TRIPS);
    revalidatePath(ROUTES.SETTINGS_ASSISTANTS);
    revalidatePath(ROUTES.LEDGER_DRAFT(identity.id));
    return null;
  }
  const scope = expenseScope(review.proposal);
  const scopes = expenseScopes(review.proposal);
  const labels = ledgerLabels(review.kind, scopes);
  const before = review.before;
  const category = await getTranslations('category');
  const pay = await getTranslations('settlement');
  const full = 'expenseId' in review.proposal ? splitReplacement(review.proposal) : review.proposal;
  const activity = await getTranslations('itinerary.activities');
  const formatActivity = (stop: NonNullable<typeof review.activity>) =>
    activity('activityOption', { day: stop.dayNumber, title: stop.title }) +
    ' · ' +
    stop.activityId.slice(-6);
  const linkedDayIds = proposalItineraryDayIds(review.proposal);
  const formatDay = (day: { dayNumber: number; title: string }) =>
    day.title ? `Day ${day.dayNumber} · ${day.title}` : `Day ${day.dayNumber}`;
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
          <Wallet className="size-5" aria-hidden="true" />
          {t(labels.review)}
          <span className="ml-auto rounded-md bg-muted px-2 py-1 text-foreground">
            {review.proposal.baseCurrency}
          </span>
        </div>
        <h1 className="break-words text-2xl font-bold">{review.tripName}</h1>
        <p className="mt-1 break-words text-sm text-muted-foreground">
          {t('by', { name: review.clientName })}
        </p>
        {pending ? (
          <>
            <p className="mt-4 text-sm leading-6">{t(labels.hint)}</p>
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
            {before && (
              <section className="my-4 space-y-2 break-words rounded-xl bg-muted p-4 text-sm">
                <h2 className="font-semibold">{t('expenseBefore')}</h2>
                <p>
                  {before.date} · {category(before.category)} · {before.description}
                </p>
                <p>
                  {pay('payer')} · {before.payerName || '—'}{' '}
                  {before.payerId && '· ' + before.payerId.slice(-6)}
                </p>
                <p className="tabular-nums">
                  {before.currency} {before.originalAmount.toFixed(2)} × {before.exchangeRate} ={' '}
                  {review.proposal.baseCurrency} {before.amount.toFixed(2)}
                </p>
                <ul className="divide-y">
                  {before.splits.map((share, i) => (
                    <li key={i} className="flex justify-between gap-2 py-1">
                      <span>
                        {share.displayName || '—'} {share.userId && '· ' + share.userId.slice(-6)}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {review.proposal.baseCurrency} {share.shareAmount.toFixed(2)}
                      </span>
                    </li>
                  ))}
                </ul>
                {review.beforeActivity && (
                  <p className="text-xs text-muted-foreground">
                    {activity('linkLabel')} · {formatActivity(review.beforeActivity)}
                  </p>
                )}
                {review.beforeItineraryDays.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('linkedItineraryDays')} ·{' '}
                    {review.beforeItineraryDays.map(formatDay).join(', ')}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">ID · {before.id}</p>
              </section>
            )}
            {proposalActivity(review.proposal) !== undefined && (
              <section className="my-4 space-y-1.5 break-words rounded-xl border bg-muted/40 p-4 text-sm">
                <h2 className="font-semibold">{activity('linkLabel')}</h2>
                <p>{review.activity ? formatActivity(review.activity) : activity('noActivity')}</p>
              </section>
            )}
            {linkedDayIds !== undefined && (
              <section className="my-4 space-y-1.5 break-words rounded-xl border bg-muted/40 p-4 text-sm">
                <h2 className="font-semibold">{t('linkedItineraryDays')}</h2>
                {linkedDayIds.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {(review.itineraryDays.length > 0
                      ? review.itineraryDays.map((day) => ({
                          id: day.id,
                          label: formatDay(day),
                        }))
                      : linkedDayIds.map((dayId) => ({ id: dayId, label: dayId.slice(-6) }))
                    ).map((item) => (
                      <li
                        key={item.id}
                        className="rounded-md bg-background px-2 py-0.5 text-xs font-medium ring-1 ring-border"
                      >
                        {item.label}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">{t('unlinkItineraryDays')}</p>
                )}
              </section>
            )}
            {review.attachments.length > 0 && (
              <DraftAttachmentList attachments={review.attachments} />
            )}
            {full ? (
              <LedgerReviewForm
                proposal={full}
                updating={!!scope}
                members={review.members}
                decide={decide}
              />
            ) : (
              'expenseId' in review.proposal && (
                <ExpenseChangeForm proposal={review.proposal} decide={decide} />
              )
            )}
          </>
        ) : (
          <div className="mt-5 space-y-4">
            <p role="status" className="rounded-xl bg-muted p-4">
              {t('ledgerResult.' + review.status)}
            </p>
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
              href={ROUTES.TRIP_DETAIL(review.tripId)}
            >
              {t('viewTrip')}
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
