import { createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mongo } from 'mongoose';
import { withMongoTransaction, type TransactionOptions } from './mongoDeadline';
import { emailChangeRequestInput, emailChangeConfirmInput } from '@travel-budget/contracts';
import { accountPolicy, claimAccountLimit, type AccountContext } from './accountEntry';
import { isAccountDuplicateKey } from './mongoErrors';

const CI = { locale: 'en', strength: 2 } as const;
const lifetime = 900_000;
// A six-digit code is cheap to enumerate from a leaked digest. Bind new codes
// to this actor and purpose, separate from legacy codes and password resets.
const codeHash = (secret: string, id: mongo.ObjectId, code: string) =>
  createHmac('sha256', secret).update(`email-change:${id.toHexString()}:${code}`).digest('hex');
const linkHash = (token: string) => createHash('sha256').update(token).digest('hex');
export class AccountEmailError extends Error {
  constructor(
    public code:
      | 'VALIDATION_ERROR'
      | 'NOT_FOUND'
      | 'SAME_EMAIL'
      | 'CONFLICT'
      | 'INVALID_CODE'
      | 'CODE_EXPIRED'
      | 'TOO_MANY_ATTEMPTS'
      | 'RESOURCE_CHANGED'
      | 'EMAIL_APPROVAL_REQUIRED'
      | 'EMAIL_DELIVERY_FAILED'
  ) {
    super(code);
  }
}
// Sourced only from the authenticated session, never the request body.
// Sessions issued before password versioning have version zero.
interface EmailActor {
  userId: string;
  authVersion?: number;
}
interface Account {
  _id: mongo.ObjectId;
  email?: string;
  locale?: string;
  isVirtual?: boolean;
  authVersion?: number;
}
interface Review {
  digest: string;
  authVersion: number;
  approved: boolean;
}
interface Candidate {
  id: string;
  newEmail: string;
  codeHash: string;
  expiresAt: Date;
  originalEmail: string;
  review: Review;
}
interface Code {
  _id: mongo.ObjectId;
  user: mongo.ObjectId;
  newEmail?: string;
  codeHash?: string;
  expiresAt: Date;
  activeExpiresAt?: Date;
  attempts?: number;
  originalEmail?: string;
  review?: Review;
  candidate?: Candidate;
}
const actorId = ({ userId }: EmailActor) => {
  if (!/^[a-f\d]{24}$/i.test(userId)) throw new AccountEmailError('NOT_FOUND');
  return new mongo.ObjectId(userId);
};
// Only this opaque, short-lived reference reaches Web settings. A newer delivery,
// including an in-flight resend, must not be cancelled by an older tab.
export interface PendingEmailChange {
  reference: string;
  remainingMs: number;
}
function pendingChange(review: Review, expiresAt: Date, now: number): PendingEmailChange {
  return {
    reference: linkHash('cancel-email-change:' + review.digest),
    remainingMs: Math.max(0, expiresAt.getTime() - now),
  };
}

function pendingFor(
  record: Code | null,
  actor: EmailActor,
  email: string | undefined,
  now: number
) {
  if (!email || !record) return null;
  const candidate = record.candidate;
  const change = candidate ?? record;
  const expiresAt = candidate?.expiresAt ?? record.activeExpiresAt;
  if (
    !change.review?.digest ||
    change.review.authVersion !== (actor.authVersion ?? 0) ||
    change.originalEmail !== email ||
    !expiresAt ||
    expiresAt.getTime() <= now ||
    (!candidate && (record.attempts ?? 0) >= 5)
  )
    return null;
  return pendingChange(change.review, expiresAt, now);
}

export async function readPendingAccountEmail(
  db: mongo.Db,
  actor: EmailActor,
  email: string,
  now = Date.now
) {
  const record = await db.collection<Code>('emailchangecodes').findOne(
    { user: actorId(actor) },
    {
      projection: {
        originalEmail: 1,
        review: 1,
        activeExpiresAt: 1,
        attempts: 1,
        'candidate.review': 1,
        'candidate.originalEmail': 1,
        'candidate.expiresAt': 1,
      },
    }
  );
  return pendingFor(record, actor, email, now());
}

// A self-only user fence serializes request/publish/confirm/cancel, including an absent code row.
async function owner(
  db: mongo.Db,
  id: mongo.ObjectId,
  options: TransactionOptions,
  actor?: EmailActor
) {
  const user = await db
    .collection<Account>('users')
    .findOneAndUpdate(
      { _id: id, isVirtual: { $ne: true } },
      { $inc: { emailChangeFence: 1 } },
      { returnDocument: 'after', projection: { email: 1, authVersion: 1, locale: 1 }, ...options() }
    );
  if (!user) throw new AccountEmailError('NOT_FOUND');
  // A password change may commit after the HTTP / RPC authentication check.
  // Mailbox reviews and delivery callbacks instead check their stored version.
  if (actor && (user.authVersion ?? 0) !== (actor.authVersion ?? 0))
    throw new AccountEmailError('RESOURCE_CHANGED');
  return user;
}
const transaction = <T>(db: mongo.Db, fn: (options: TransactionOptions) => Promise<T>) =>
  db.client.withSession((session) =>
    withMongoTransaction(session, (_, options) => fn(options), {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary',
      budgetMS: 20_000,
    })
  );
async function unique(
  db: mongo.Db,
  id: mongo.ObjectId,
  email: string,
  options: TransactionOptions
) {
  if (
    await db
      .collection('users')
      .findOne({ email, _id: { $ne: id } }, { ...options(), collation: CI, projection: { _id: 1 } })
  )
    throw new AccountEmailError('CONFLICT');
}
function limitContext(context: AccountContext) {
  return {
    ...context,
    policy: {
      ...accountPolicy,
      send: { windowMs: 3_600_000, maximum: 5, gapMs: 60_000 },
      verify: { windowMs: lifetime, maximum: 10, gapMs: 0 },
    },
  };
}
export type EmailChangeDelivery = (
  email: string,
  code: string,
  locale: string,
  review: { email: string; token: string; locale: string }
) => Promise<boolean>;
export async function requestAccountEmail(
  db: mongo.Db,
  actor: EmailActor,
  raw: unknown,
  context: AccountContext,
  deliver: EmailChangeDelivery
) {
  const { sent, newEmail } = await requestPendingAccountEmail(db, actor, raw, context, deliver);
  return { sent, newEmail };
}

export async function requestPendingAccountEmail(
  db: mongo.Db,
  actor: EmailActor,
  raw: unknown,
  context: AccountContext,
  deliver: EmailChangeDelivery
) {
  const parsed = emailChangeRequestInput.safeParse(raw);
  if (!parsed.success) throw new AccountEmailError('VALIDATION_ERROR');
  const id = actorId(actor),
    now = (context.now ?? Date.now)();
  const input = parsed.data;
  // Authenticated actor is the quota identity, never an arbitrary victim email or forwarded header.
  await claimAccountLimit(db, limitContext(context), 'send', `email-change:${id.toHexString()}`);
  const candidate = await transaction(db, async (options) => {
    const user = await owner(db, id, options, actor);
    if (!user.email) throw new AccountEmailError('EMAIL_DELIVERY_FAILED');
    if (user.email.toLowerCase() === input.new_email) throw new AccountEmailError('SAME_EMAIL');
    await unique(db, id, input.new_email, options);
    const codes = db.collection<Code>('emailchangecodes');
    const previous = await codes.findOne({ user: id }, options());
    const rowId = previous?._id ?? new mongo.ObjectId();
    const token = rowId.toHexString() + '.' + randomBytes(32).toString('base64url');
    let code: string;
    let digest: string;
    do {
      code = randomInt(0, 1_000_000).toString().padStart(6, '0');
      digest = codeHash(context.secret, id, code);
    } while (digest === previous?.codeHash || digest === previous?.candidate?.codeHash);
    const next: Candidate = {
      id: randomUUID(),
      newEmail: input.new_email,
      codeHash: digest,
      expiresAt: new Date(now + lifetime),
      originalEmail: user.email,
      review: { digest: linkHash(token), authVersion: user.authVersion ?? 0, approved: false },
    };
    await codes.updateOne(
      { user: id },
      {
        $set: {
          candidate: next,
          ...(previous?.codeHash
            ? { activeExpiresAt: previous.activeExpiresAt ?? previous.expiresAt }
            : {}),
          expiresAt: new Date(
            Math.max(previous?.expiresAt.getTime() ?? 0, next.expiresAt.getTime())
          ),
        },
        $setOnInsert: { _id: rowId, createdAt: new Date(now) },
      },
      { upsert: true, ...options() }
    );
    const locale = user.locale ?? 'zh';
    return {
      next,
      code,
      locale: input.locale ?? locale,
      review: { email: user.email, token, locale },
    };
  });
  let delivered = false;
  try {
    delivered = await deliver(input.new_email, candidate.code, candidate.locale, candidate.review);
  } catch {
    /* Transport failure is an explicit delivery failure; never log secrets. */
  }
  const published = await transaction(db, async (options) => {
    const user = await owner(db, id, options);
    const codes = db.collection<Code>('emailchangecodes');
    const record = await codes.findOne({ user: id, 'candidate.id': candidate.next.id }, options());
    if (!record) return false; // Cancel/confirm/newer send wins over a delayed mail provider.
    if (
      !delivered ||
      (user.authVersion ?? 0) !== candidate.next.review.authVersion ||
      (user.email ?? '') !== candidate.next.originalEmail ||
      candidate.next.expiresAt.getTime() <= (context.now ?? Date.now)()
    ) {
      if (record.codeHash)
        await codes.updateOne(
          { _id: record._id },
          {
            $unset: { candidate: '' },
            $set: { expiresAt: record.activeExpiresAt ?? record.expiresAt },
          },
          options()
        );
      else await codes.deleteOne({ _id: record._id }, options());
      return false;
    }
    await codes.updateOne(
      { _id: record._id },
      {
        $set: {
          newEmail: candidate.next.newEmail,
          codeHash: candidate.next.codeHash,
          expiresAt: candidate.next.expiresAt,
          activeExpiresAt: candidate.next.expiresAt,
          originalEmail: candidate.next.originalEmail,
          review: candidate.next.review,
          attempts: 0,
        },
        $unset: { candidate: '' },
      },
      options()
    );
    return true;
  });
  if (!delivered) throw new AccountEmailError('EMAIL_DELIVERY_FAILED');
  if (!published) throw new AccountEmailError('RESOURCE_CHANGED');
  return {
    sent: true as const,
    newEmail: input.new_email,
    pending: pendingChange(
      candidate.next.review,
      candidate.next.expiresAt,
      (context.now ?? Date.now)()
    ),
  };
}

// The old mailbox link is a capability for one published change. It never
// authenticates a browser, chooses an actor or changes the email on its own.
export async function reviewAccountEmail(
  db: mongo.Db,
  token: string,
  decision: 'preview' | 'approve' | 'cancel',
  now = Date.now
) {
  const match = { _id: new mongo.ObjectId(token.slice(0, 24)), 'review.digest': linkHash(token) };
  return transaction(db, async (options) => {
    const codes = db.collection<Code>('emailchangecodes');
    const record = await codes.findOne(match, options());
    if (!record?.review || !record.newEmail || !record.originalEmail || !record.activeExpiresAt)
      throw new AccountEmailError('INVALID_CODE');
    // Preview is strictly read-only, including for mail scanners. A write
    // takes the same owner fence as a resend, cancellation or password reset.
    const user =
      decision === 'preview'
        ? await db
            .collection<Account>('users')
            .findOne(
              { _id: record.user, isVirtual: { $ne: true } },
              { ...options(), projection: { email: 1, authVersion: 1 } }
            )
        : await owner(db, record.user, options);
    if (
      !user ||
      user.email !== record.originalEmail ||
      (user.authVersion ?? 0) !== record.review.authVersion ||
      record.activeExpiresAt.getTime() <= now() ||
      (record.attempts ?? 0) >= 5
    )
      throw new AccountEmailError('INVALID_CODE');
    if (decision === 'cancel') {
      await codes.deleteOne(match, options());
      return { status: 'cancelled' as const };
    }
    if (decision === 'approve' && !record.review.approved) {
      await codes.updateOne(match, { $set: { 'review.approved': true } }, options());
    }
    return {
      status:
        decision === 'approve' || record.review.approved
          ? ('approved' as const)
          : ('pending' as const),
      email: record.newEmail,
    };
  });
}

/** Legacy Web accepts only code. Native/new Web bind the confirmation to the displayed new email. */
export async function confirmAccountEmail(
  db: mongo.Db,
  actor: EmailActor,
  raw: unknown,
  context: AccountContext
) {
  const parsed = emailChangeConfirmInput
    .extend({ new_email: emailChangeConfirmInput.shape.new_email.optional() })
    .safeParse(raw);
  if (!parsed.success) throw new AccountEmailError('VALIDATION_ERROR');
  const input = parsed.data;
  const id = actorId(actor);
  await claimAccountLimit(db, limitContext(context), 'verify', `email-change:${id.toHexString()}`);
  try {
    const result = await transaction(db, async (options) => {
      const user = await owner(db, id, options, actor);
      const codes = db.collection<Code>('emailchangecodes');
      const record = await codes.findOne({ user: id }, options());
      if (!record?.codeHash || !record.newEmail) return { error: 'INVALID_CODE' as const };
      if (input.new_email !== undefined && input.new_email !== record.newEmail)
        return { error: 'RESOURCE_CHANGED' as const };
      // Never grandfather a code issued before old-mailbox approval existed.
      if (
        !record.review?.digest ||
        !record.activeExpiresAt ||
        !record.originalEmail ||
        user.email !== record.originalEmail ||
        (user.authVersion ?? 0) !== record.review.authVersion
      )
        return { error: 'RESOURCE_CHANGED' as const };
      if (record.activeExpiresAt.getTime() <= (context.now ?? Date.now)())
        return { error: 'CODE_EXPIRED' as const };
      if ((record.attempts ?? 0) >= 5) return { error: 'TOO_MANY_ATTEMPTS' as const };
      if (record.review.approved !== true) return { error: 'EMAIL_APPROVAL_REQUIRED' as const };
      if (record.codeHash !== codeHash(context.secret, id, input.code)) {
        await codes.updateOne({ _id: record._id }, { $inc: { attempts: 1 } }, options());
        return { error: 'INVALID_CODE' as const };
      }
      await unique(db, id, record.newEmail, options);
      await db
        .collection('users')
        .updateOne({ _id: id }, { $set: { email: record.newEmail } }, options());
      // Codes issued to the previous mailbox cannot become valid recovery codes for the new one.
      await db.collection('passwordresetcodes').deleteMany({ user: id }, options());
      await codes.deleteOne({ _id: record._id }, options());
      return { changed: true as const, email: record.newEmail };
    });
    if ('error' in result) throw new AccountEmailError(result.error!);
    return result;
  } catch (error) {
    if (isAccountDuplicateKey(error)) throw new AccountEmailError('CONFLICT');
    throw error;
  }
}
export async function cancelAccountEmail(
  db: mongo.Db,
  actor: EmailActor,
  // The existing native API cancels the user's pending change without a reference.
  expected?: { reference: string | undefined }
) {
  const id = actorId(actor);
  return transaction(db, async (options) => {
    const user = await owner(db, id, options, actor);
    const codes = db.collection<Code>('emailchangecodes');
    if (expected) {
      const record = await codes.findOne({ user: id }, options());
      if (!record && expected.reference === undefined) return { cancelled: true as const };
      const pending = pendingFor(record, actor, user.email, Date.now());
      if (!pending || pending.reference !== expected.reference)
        throw new AccountEmailError('RESOURCE_CHANGED');
    }
    await codes.deleteOne({ user: id }, options());
    return { cancelled: true as const };
  });
}
