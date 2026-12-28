import { dbConnect } from './mongodb';
import { getEnv } from './env';
import { sendEmail, sendEmailBatch } from './email';
import {
  buildPasswordResetEmail,
  buildEmailChangeEmail,
  buildEmailReviewEmail,
} from './emailTemplates';
import type { EmailChangeDelivery } from './accountEmail';
import { ROUTES } from '@/constants/routes';
import { trustedAccountSource, type AccountContext } from './accountEntry';

export async function accountEnvironment(headers: Pick<Headers, 'get'>) {
  const connection = await dbConnect();
  if (!connection.connection.db) throw new Error('Database unavailable');
  const context: AccountContext = {
    secret: getEnv().JWT_SECRET,
    source: trustedAccountSource(headers),
  };
  return { db: connection.connection.db, context };
}
export async function deliverAccountReset(email: string, code: string, locale: string) {
  const content = await buildPasswordResetEmail({ code, locale, expiresMinutes: 15 });
  return sendEmail({ to: email, content });
}

export const deliverAccountEmail: EmailChangeDelivery = async (email, code, locale, review) => {
  // Never build a security link from a request header. Fragments are not sent
  // in the request URL, even when the mail client previews the page.
  const origin = getEnv().APP_URL?.replace(/\/+$/, '');
  const url = origin && URL.parse(origin);
  if (
    !url ||
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    return false;
  const link = origin + ROUTES.EMAIL_CHANGE_REVIEW + '#' + review.token;
  const [reviewMail, codeMail] = await Promise.all([
    buildEmailReviewEmail({ locale: review.locale, link, email, expiresMinutes: 15 }),
    buildEmailChangeEmail({ code, locale, expiresMinutes: 15 }),
  ]);
  // Separate envelopes. Neither mailbox receives both proofs.
  return (
    (await sendEmailBatch([
      { to: review.email, content: reviewMail },
      { to: email, content: codeMail },
    ])) === 2
  );
};
