import { z } from 'zod';
import { cookies } from 'next/headers';
import { decrypt } from '@/lib/auth';
import { dbConnect } from '@/lib/mongodb';
import { deletionConfirmed } from '@/lib/accountDeletion';
import { login, logout, register } from '@/actions/auth.actions';
import type { ErrorCode } from '@/actions/types';
import { loginSchema, registerSchema } from '@/lib/validation';
import { readText } from '@/lib/mcp/body';

const command = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('deletionStatus'),
    expectedAccount: z.string().regex(/^[a-f0-9]{24}$/i),
    requestId: z.uuidv4(),
  }),
  z.strictObject({ action: z.literal('login'), input: loginSchema.strict() }),
  z.strictObject({ action: z.literal('register'), input: registerSchema }),
  z.strictObject({
    action: z.literal('logout'),
    expectedAccount: z
      .string()
      .regex(/^(?:[a-f0-9]{24})?$/i)
      .optional(),
  }),
]);

const headers = { 'Cache-Control': 'private, no-store' };
const empty = (status: number) => new Response(null, { status, headers });
const statusByCode: Partial<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  CONFLICT: 409,
  RATE_LIMITED: 429,
};

// Only normalize a host and optional port. URL parsers would otherwise accept
// userinfo, paths or a list of forwarded hosts as part of the target.
function sameOrigin(request: Request) {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const host = request.headers.get('host');
  if (!host || !/^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d{1,5})?$/i.test(host)) return false;
  const protocol =
    request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.slice(0, -1);
  if (protocol !== 'https' && protocol !== 'http') return false;
  const target = URL.parse(protocol + '://' + host);
  return target !== null && request.headers.get('origin') === target.origin;
}

// Route Handlers do not inherit Server Action origin checks. Require same-origin
// JSON before reading credentials or touching the browser's session.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return empty(403);
  const type = request.headers.get('content-type');
  if (type?.includes(',') || type?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return empty(415);

  let data: z.infer<typeof command>;
  try {
    const raw = await readText(request);
    if (raw === 413) return empty(413);
    if (!raw) return empty(400);
    data = command.parse(JSON.parse(raw));
  } catch {
    return empty(400);
  }
  // The account and all sessions are already gone on success. The signed
  // cookie plus the original random request id can only confirm that result.
  if (data.action === 'deletionStatus') {
    try {
      const token = (await cookies()).get('session')?.value;
      const signed = token && (await decrypt(token));
      if (!signed || signed.userId !== data.expectedAccount) return empty(401);
      const db = (await dbConnect()).connection.db!;
      return empty((await deletionConfirmed(db, signed.userId, data.requestId)) ? 204 : 404);
    } catch {
      return empty(503);
    }
  }
  const result =
    data.action === 'login'
      ? await login(data.input)
      : data.action === 'register'
        ? await register(data.input)
        : await logout(data.expectedAccount);
  // No streamed layout or user data. The next document loads the new identity.
  if (result.success) {
    if ('sessionCreated' in result.data && !result.data.sessionCreated) return empty(201);
    return empty(204);
  }
  return Response.json(result, {
    status: statusByCode[result.code ?? 'INTERNAL_ERROR'] ?? 500,
    headers: { ...headers, ...(result.retryAfter && { 'Retry-After': String(result.retryAfter) }) },
  });
}
