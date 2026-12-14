import { createHash } from 'node:crypto';
import { chatgptFileUrl, downloadChatgptFile } from './chatgptFile';
import { mongo } from 'mongoose';
import { assertBlobsAvailable, retireUnreferencedBlobs } from '@/lib/blobReferences';
import {
  getObjectHeadBytes,
  headObject,
  presignGet,
  presignPut,
  putObjectBytes,
} from '@/lib/storage';
import { buildObjectKey, RECEIPT_CONTENT_TYPES, validateUpload } from '@/lib/uploads';
import { TripWriteError } from '@/lib/tripWriteTransaction';
import { hasScope, type OAuthGrant } from './access';
import {
  MAX_ATTACHMENTS_PER_ITEM,
  attachmentContentTypeSchema,
  attachmentTargetSchema,
  attachmentUploadId,
  prepareUploadSchema,
  importAttachmentSchema,
  uploadIdListSchema,
  type AttachmentPreview,
  type AttachmentTarget,
  type StoredDraftAttachment,
} from './attachmentSchemas';
import { insertOnce } from './insertOnce';
import { hash, oauthConfig } from './oauth/config';
import { draftGrant, memberTrips, withinLimit } from './oauth/grants';

export {
  MAX_ATTACHMENTS_PER_ITEM,
  attachmentContentTypeSchema,
  attachmentTargetSchema,
  attachmentUploadId,
  prepareUploadSchema,
  uploadIdListSchema,
  type AttachmentPreview,
  type AttachmentTarget,
  type StoredDraftAttachment,
};

export const MCP_ATTACHMENT_UPLOADS = 'mcpattachmentuploads';

type UploadDoc = {
  _id: string;
  actorId: string;
  grantId: string;
  clientId: string;
  tripId: string;
  requestId: string;
  target: AttachmentTarget;
  key: string;
  contentType: (typeof RECEIPT_CONTENT_TYPES)[number];
  size: number;
  fileName?: string;
  imported?: { fileHash: string; digest: string; ready: boolean };
  status: 'pending' | 'reserved' | 'committed' | 'retired';
  draftId?: string;
  createdAt: Date;
  expiresAt: Date;
  // Open tickets must survive until cleanup has queued their storage keys.
  purgeAt?: Date;
};

const uploads = (db: mongo.Db) => db.collection<UploadDoc>(MCP_ATTACHMENT_UPLOADS);
const hidden = { error: 'NOT_FOUND' } as const;
const ticketLifetimeMs = 30 * 60_000;
const presignLifetimeMs = 120_000;
const dayMs = 86_400_000;

export function matchesAttachmentMagicBytes(contentType: string, bytes: Buffer): boolean {
  switch (contentType) {
    case 'image/jpeg':
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png':
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case 'image/webp':
      return (
        bytes.length >= 12 &&
        bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
        bytes.subarray(8, 12).toString('latin1') === 'WEBP'
      );
    case 'application/pdf':
      return bytes.length >= 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-';
    default:
      return false;
  }
}

async function uploadAccess(
  db: mongo.Db,
  grant: OAuthGrant,
  input: { target: AttachmentTarget; tripId: string; requestId: string }
) {
  const config = oauthConfig();
  const kind = input.target === 'receipt' ? ('expenses' as const) : ('itinerary' as const);
  const baseScope =
    input.target === 'receipt' ? ('expenses:draft' as const) : ('itinerary:draft' as const);
  const attachScope =
    input.target === 'receipt' ? ('expenses:attach' as const) : ('itinerary:attach' as const);
  const { actorId, clientId, grantId } = grant;
  const { tripId } = input;
  const ref = { actorId, clientId, grantId, tripId };

  if (
    !config ||
    !grant.trips.some(
      (t) => t.tripId === tripId && hasScope(t.scopes, baseScope) && hasScope(t.scopes, attachScope)
    )
  )
    return null;

  const access = await draftGrant(db, config, kind, ref, undefined, attachScope);
  const [membership] = access ? await memberTrips(db, actorId, [tripId]) : [];
  if (!access || !membership || (input.target === 'itinerary' && !membership.isAdmin)) return null;

  const _id = 'u_' + hash(JSON.stringify([grantId, tripId, input.target, input.requestId]));
  return { _id, ref, access };
}

function ticket(row: UploadDoc) {
  return {
    tripId: row.tripId,
    uploadId: row._id,
    target: row.target,
    contentType: row.contentType,
    size: row.size,
    ...(row.fileName ? { fileName: row.fileName } : {}),
    ticketExpiresAt: row.expiresAt.toISOString(),
  };
}

export async function prepareAttachmentUpload(db: mongo.Db, grant: OAuthGrant, args: unknown) {
  const parsed = prepareUploadSchema.safeParse(args);
  if (!parsed.success) return { error: 'INVALID_ARGUMENTS' };
  const input = parsed.data;
  if (!validateUpload(input.target, input.contentType, input.size).ok)
    return { error: 'INVALID_ARGUMENTS' };

  const context = await uploadAccess(db, grant, input);
  if (!context) return hidden;
  const { _id, ref, access } = context;
  const { tripId, actorId, clientId } = ref;
  const issueUrl = async (row: UploadDoc) => {
    if (
      row.imported ||
      row.target !== input.target ||
      row.contentType !== input.contentType ||
      row.size !== input.size ||
      (row.fileName ?? undefined) !== (input.fileName ?? undefined)
    )
      return { error: 'REQUEST_ID_REUSED' };
    if (row.status === 'retired') return { error: 'UPLOAD_EXPIRED' };
    if (row.status !== 'pending') return { error: 'UPLOAD_ALREADY_USED' };
    // Leave two minutes for the PUT before expiry cleanup can retire the key.
    if (Date.now() + presignLifetimeMs >= row.expiresAt.getTime())
      return { error: 'UPLOAD_EXPIRED' };
    const url = await presignPut('receipts', row.key, row.contentType, { immutable: true });
    return {
      ...ticket(row),
      upload: {
        method: 'PUT' as const,
        url,
        headers: {
          'Content-Type': row.contentType,
          'If-None-Match': '*',
        },
        expiresAt: new Date(Date.now() + presignLifetimeMs).toISOString(),
      },
    };
  };

  const existing = await uploads(db).findOne({ _id, ...ref });
  if (existing) return issueUrl(existing);

  if (!(await withinLimit(db, 'upload:' + actorId + ':' + clientId, 30)))
    return { error: 'RATE_LIMITED' };

  const now = Date.now();
  const expiresAt = new Date(Math.min(now + ticketLifetimeMs, access.expiresAt.getTime()));
  if (now + presignLifetimeMs >= expiresAt.getTime()) return { error: 'REQUEST_EXPIRED' };

  const doc: UploadDoc = {
    _id,
    ...ref,
    requestId: input.requestId,
    target: input.target,
    // Server-owned storage key; clients never choose or inspect object keys.
    key: buildObjectKey(input.target, tripId, input.contentType),
    contentType: input.contentType,
    size: input.size,
    ...(input.fileName ? { fileName: input.fileName } : {}),
    status: 'pending',
    createdAt: new Date(now),
    expiresAt,
  };
  const stored = await insertOnce<UploadDoc>(
    doc,
    (value) => uploads(db).insertOne(value),
    () => uploads(db).findOne({ _id, ...ref })
  );
  return issueUrl(stored);
}

// The same request ID namespace is shared with presigned PUT. Only a file hash and a
// digest survive a retry. A refreshed temporary URL is never persisted or returned.
export async function importChatgptAttachment(db: mongo.Db, grant: OAuthGrant, args: unknown) {
  const input = importAttachmentSchema.safeParse(args).data;
  if (!input || !chatgptFileUrl(input.file.download_url)) return { error: 'INVALID_ARGUMENTS' };
  const { target, tripId, requestId, file } = input;
  const context = await uploadAccess(db, grant, input);
  if (!context) return hidden;
  const { _id, ref } = context;
  const fileHash = hash(file.file_id);
  const mime = (v?: string) => v?.split(';')[0].trim().toLowerCase();
  const matchesType = (value: string | undefined, actual: string) =>
    value === undefined || mime(value) === 'application/octet-stream' || mime(value) === actual;
  const check = (row: UploadDoc) => {
    if (
      row.imported?.fileHash !== fileHash ||
      (file.file_name && file.file_name !== row.fileName) ||
      !matchesType(file.mime_type, row.contentType)
    )
      return { error: 'REQUEST_ID_REUSED' };
    if (row.status === 'retired' || row.expiresAt.getTime() <= Date.now())
      return { error: 'UPLOAD_EXPIRED' };
    if (row.status !== 'pending') return { error: 'UPLOAD_ALREADY_USED' };
    if (row.imported.ready) return ticket(row);
  };
  const load = () => uploads(db).findOne({ _id, ...ref });
  const previous = await load();
  const replay = previous && check(previous);
  if (replay) return replay;
  if (!(await withinLimit(db, 'upload:' + ref.actorId + ':' + ref.clientId, 30)))
    return { error: 'RATE_LIMITED' };
  const downloaded = await downloadChatgptFile(file.download_url);
  if ('error' in downloaded) return downloaded;
  const { bytes } = downloaded;
  const contentType = RECEIPT_CONTENT_TYPES.find((type) =>
    matchesAttachmentMagicBytes(type, bytes)
  );
  if (
    !contentType ||
    !matchesType(downloaded.mime, contentType) ||
    !matchesType(file.mime_type, contentType) ||
    !validateUpload(target, contentType, bytes.length).ok
  )
    return { error: 'INVALID_ATTACHMENT' };

  // A grant or admin role may have changed during the external download.
  const current = await uploadAccess(db, grant, input);
  if (!current) return hidden;
  const now = Date.now();
  const expiresAt = new Date(Math.min(now + ticketLifetimeMs, current.access.expiresAt.getTime()));
  if (now + presignLifetimeMs >= expiresAt.getTime()) return { error: 'REQUEST_EXPIRED' };
  const digest = createHash('sha256').update(bytes).digest('hex');
  // Register cleanup ownership before writing R2. Only the winning ticket's key is used.
  const row =
    previous ??
    (await insertOnce<UploadDoc>(
      {
        _id,
        ...ref,
        requestId,
        target,
        contentType,
        size: bytes.length,
        ...(file.file_name ? { fileName: file.file_name } : {}),
        key: buildObjectKey(target, tripId, contentType),
        imported: { fileHash, digest, ready: false },
        status: 'pending',
        createdAt: new Date(now),
        expiresAt,
      },
      (value) => uploads(db).insertOne(value),
      load
    ));
  if (row.imported?.digest !== digest) return { error: 'REQUEST_ID_REUSED' };
  const result = check(row);
  if (result) return result;
  if (Date.now() + presignLifetimeMs >= row.expiresAt.getTime()) return { error: 'UPLOAD_EXPIRED' };
  try {
    await putObjectBytes('receipts', row.key, contentType, bytes, { immutable: true });
  } catch (error) {
    // A concurrent identical PUT or a lost acknowledgement can leave the object present.
    // Only this immutable, digest-bound server ticket can write this key.
    if ((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode !== 412)
      return { error: 'FILE_IMPORT_FAILED' };
    const head = await headObject('receipts', row.key, { strict: true });
    if (head?.size !== row.size || head.contentType !== row.contentType)
      return { error: 'FILE_IMPORT_FAILED' };
  }
  const saved = await uploads(db).updateOne(
    { _id, ...ref, status: 'pending', key: row.key, expiresAt: { $gt: new Date() } },
    { $set: { imported: { fileHash, digest, ready: true } } }
  );
  if (!saved.matchedCount) return { error: 'UPLOAD_ALREADY_USED' };
  return ticket(row);
}

async function verifyUploads(
  db: mongo.Db,
  ref: { actorId: string; grantId: string; clientId: string; tripId: string },
  target: AttachmentTarget,
  uploadIds: readonly string[]
): Promise<{ attachments: StoredDraftAttachment[] } | { error: string }> {
  if (new Set(uploadIds).size !== uploadIds.length) return { error: 'INVALID_ARGUMENTS' };

  const rows = await uploads(db)
    .find({ _id: { $in: [...uploadIds] }, ...ref, target })
    .toArray();
  const byId = new Map(rows.map((row) => [row._id, row]));
  const ordered: UploadDoc[] = [];
  const now = Date.now();
  for (const id of uploadIds) {
    const row = byId.get(id);
    if (!row) return { error: 'UPLOAD_NOT_FOUND' };
    if (row.status === 'retired' || row.expiresAt.getTime() <= now)
      return { error: 'UPLOAD_EXPIRED' };
    if (row.status !== 'pending') return { error: 'UPLOAD_ALREADY_USED' };
    if (row.imported && !row.imported.ready) return { error: 'UPLOAD_INCOMPLETE' };
    ordered.push(row);
  }

  // Verify every uploaded blob in R2 before reserving (exact size, MIME type, and file signature).
  for (const row of ordered) {
    const head = await headObject('receipts', row.key, { strict: true });
    if (
      !head ||
      head.size !== row.size ||
      head.contentType !== row.contentType ||
      !validateUpload(target, head.contentType, head.size).ok
    )
      return { error: 'UPLOAD_INCOMPLETE' };
    const magic = await getObjectHeadBytes('receipts', row.key, 16, { strict: true });
    if (!magic || !matchesAttachmentMagicBytes(row.contentType, magic))
      return { error: 'UPLOAD_INCOMPLETE' };
  }

  return {
    attachments: ordered.map((row) => ({
      uploadId: row._id,
      key: row.key,
      contentType: row.contentType,
      size: row.size,
      ...(row.fileName ? { fileName: row.fileName } : {}),
    })),
  };
}

class UploadConflict extends Error {}

type AttachmentDraft = Pick<
  UploadDoc,
  '_id' | 'actorId' | 'grantId' | 'clientId' | 'tripId' | 'expiresAt'
> & {
  attachments?: StoredDraftAttachment[];
};

// Verify R2 outside the transaction. Insert the unique draft first so simultaneous retries
// cannot release each other's reservations, even after a lost commit acknowledgement.
export async function insertDraftWithUploads<T extends AttachmentDraft>(
  db: mongo.Db,
  draft: T,
  target: AttachmentTarget,
  uploadIds: readonly string[],
  insert: (value: T, session?: mongo.ClientSession) => Promise<unknown>,
  load: () => Promise<T | null>
): Promise<T | { error: string }> {
  if (!uploadIds.length) return insertOnce(draft, insert, load);
  const { actorId, grantId, clientId, tripId } = draft;
  const ref = { actorId, grantId, clientId, tripId };
  const verified = await verifyUploads(db, ref, target, uploadIds);
  // The original request may have completed since the caller's first lookup.
  if ('error' in verified) return (await load()) ?? verified;
  const candidate = { ...draft, attachments: verified.attachments };
  try {
    return await insertOnce<T>(
      candidate,
      (value) =>
        db.client.withSession((session) =>
          session.withTransaction(
            async () => {
              await insert(value, session);
              const claimed = await uploads(db).updateMany(
                {
                  _id: { $in: [...uploadIds] },
                  ...ref,
                  target,
                  status: 'pending',
                  expiresAt: { $gt: new Date() },
                },
                { $set: { status: 'reserved', draftId: draft._id, expiresAt: draft.expiresAt } },
                { session }
              );
              if (claimed.modifiedCount !== uploadIds.length) throw new UploadConflict();
            },
            {
              readConcern: { level: 'snapshot' },
              writeConcern: { w: 'majority' },
              timeoutMS: 20_000,
            }
          )
        ),
      load
    );
  } catch (error) {
    if (error instanceof UploadConflict) return { error: 'UPLOAD_ALREADY_USED' };
    throw error;
  }
}

export async function finalizeDraftUploads(
  db: mongo.Db,
  session: mongo.ClientSession,
  tripId: string,
  draftId: string,
  attachments: readonly StoredDraftAttachment[] | undefined,
  outcome: 'committed' | 'retired',
  options: () => mongo.FindOptions = () => ({ session })
) {
  if (!attachments?.length) return;
  const ids = attachments.map((a) => a.uploadId);
  const keys = attachments.map((a) => a.key);
  if (outcome === 'committed') {
    await assertBlobsAvailable(db, session, keys, options);
  }
  const finalized = await uploads(db).updateMany(
    { _id: { $in: ids }, tripId, draftId, status: 'reserved' },
    { $set: { status: outcome, purgeAt: new Date(Date.now() + 31 * dayMs) } },
    options()
  );
  if (finalized.modifiedCount !== ids.length) throw new TripWriteError('CONFLICT');
  if (outcome === 'retired') {
    await retireUnreferencedBlobs(db, session, tripId, keys, options);
  }
}

export async function signDraftAttachments(
  attachments: readonly StoredDraftAttachment[] | undefined
): Promise<AttachmentPreview[]> {
  if (!attachments?.length) return [];
  return Promise.all(
    attachments.map(async (item) => ({
      uploadId: item.uploadId,
      contentType: item.contentType,
      size: item.size,
      ...(item.fileName ? { fileName: item.fileName } : {}),
      url: await presignGet('receipts', item.key, { noStore: true }),
    }))
  );
}

/** Service-owned expiry: abandoned uploads and expired/revoked drafts cannot strand R2 objects. */
export async function expireMcpAttachmentUploads(
  db: mongo.Db,
  options: { now?: Date; deadline?: number } = {}
) {
  const now = options.now ?? new Date();
  const collection = uploads(db);
  const candidates = await collection
    .find({ status: { $in: ['pending', 'reserved'] }, expiresAt: { $lte: now } })
    .limit(25)
    .toArray();
  let retired = 0;
  for (const candidate of candidates) {
    if (options.deadline && Date.now() >= options.deadline) break;
    const changed = await db.client.withSession((session) =>
      session.withTransaction(
        async () => {
          await db
            .collection('trips')
            .updateOne(
              { _id: new mongo.ObjectId(candidate.tripId) },
              { $inc: { expenseDeliveryFence: 1 } },
              { session }
            );
          const row = await collection.findOne(
            {
              _id: candidate._id,
              status: { $in: ['pending', 'reserved'] },
              expiresAt: { $lte: now },
            },
            { session }
          );
          if (!row) return false;
          await retireUnreferencedBlobs(db, session, row.tripId, [row.key]);
          await collection.updateOne(
            { _id: row._id },
            { $set: { status: 'retired', purgeAt: new Date(now.getTime() + 31 * dayMs) } },
            { session }
          );
          return true;
        },
        { writeConcern: { w: 'majority' }, readConcern: { level: 'snapshot' }, timeoutMS: 20_000 }
      )
    );
    if (changed) retired++;
  }
  return retired;
}
