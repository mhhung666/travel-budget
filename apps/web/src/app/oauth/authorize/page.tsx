import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ShieldCheck } from 'lucide-react';
import { getSession } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import {
  authorizationRequest,
  createConsent,
  canSubmitConsent,
  callbackUrl,
  oauthConfig,
} from '@/lib/mcp/oauth/config';
import {
  approve,
  memberTrips,
  selection,
  pendingUpgrade,
  approveUpgrade,
} from '@/lib/mcp/oauth/grants';
import { ConsentForm } from './ConsentForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'same-origin', robots: { index: false, follow: false } };

export default async function Authorize({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const config = oauthConfig();
  if (!config) notFound();
  const params = await searchParams;
  const request = authorizationRequest(config, params);
  const t = await getTranslations('assistants');
  if (!request)
    return (
      <main role="alert" className="mx-auto max-w-lg p-8">
        {t('invalid')}
      </main>
    );
  const session = await getSession();
  if (!session) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params))
      if (typeof value === 'string') query.set(key, value);
    redirect('/login?redirect=' + encodeURIComponent('/oauth/authorize?' + query));
  }
  const db = (await dbConnect()).connection.db!;
  const trips = await memberTrips(db, session.userId);
  const consent = createConsent(request, session);
  const offer = await pendingUpgrade(db, config, session, request);
  // Next encrypts the captured request, actor, expiry and one-time grant ID.
  // Never use a redirect URI or client ID from the submitted form.
  async function decide(data: FormData) {
    'use server';
    const current = oauthConfig();
    const viewer = await getSession();
    if (
      !current ||
      !viewer ||
      !canSubmitConsent(current, consent, viewer, (await headers()).get('origin'))
    )
      notFound();
    const { request: pending, nonce } = consent;
    if (offer && data.get('decision') === 'upgrade') {
      const code = await approveUpgrade(
        (await dbConnect()).connection.db!,
        current,
        viewer,
        pending,
        offer,
        data
      );
      redirect(callbackUrl(pending, current.issuer, code ?? undefined));
    }
    if (data.get('decision') !== 'allow') redirect(callbackUrl(pending, current.issuer));
    const selected = selection(data, pending);
    if (!selected) redirect(callbackUrl(pending, current.issuer));
    const requested = pending.requested.filter(
      (scope) => scope !== 'offline_access' || data.has('offline_access')
    );
    const code = await approve(
      (await dbConnect()).connection.db!,
      current,
      { ...pending, requested },
      viewer,
      selected,
      nonce
    );
    redirect(callbackUrl(pending, current.issuer, code ?? undefined));
  }
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-5 flex items-center gap-2 font-semibold text-primary">
        <ShieldCheck aria-hidden="true" className="size-5" />
        Travel Budget
      </div>
      <h1 className="break-words text-2xl font-bold">
        {t('authorize', { name: request.clientName })}
      </h1>
      <p className="mt-2 break-all text-sm text-muted-foreground">
        @{session.username} · {new URL(request.redirectUri).origin}
      </p>
      <p className="mt-5 text-sm leading-6">{t('explain')}</p>
      <p className="my-3 text-sm text-muted-foreground">{t('short')}</p>
      <ConsentForm offer={offer} trips={trips} requested={request.requested} decide={decide} />
    </main>
  );
}
