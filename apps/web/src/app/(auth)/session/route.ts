import { z } from 'zod';
import { login, logout, register } from '@/actions/auth.actions';
import type { ErrorCode } from '@/actions/types';
import { loginSchema, registerSchema } from '@/lib/validation';
import { readText } from '@/lib/mcp/body';

const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('login'), input: loginSchema.strict() }),
  z.strictObject({ action: z.literal('register'), input: registerSchema }),
  z.strictObject({ action: z.literal('logout') }),
]);

const headers = { 'Cache-Control': 'private, no-store' };
const reject = (status: number) => new Response(null, { status, headers });
const statusByCode: Partial<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  CONFLICT: 409,
  RATE_LIMITED: 429,
};

// Route Handlers do not inherit Server Action origin checks. Require same-origin
// JSON before reading credentials or touching the browser's session.
export async function POST(request: Request) {
  const host = request.headers.get('host');
  const protocol =
    request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.slice(0, -1);
  const site = request.headers.get('sec-fetch-site');
  if (
    !host ||
    !['https', 'http'].includes(protocol) ||
    request.headers.get('origin') !== protocol + '://' + host ||
    (site !== null && site !== 'same-origin')
  )
    return reject(403);
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return reject(415);

  let data: z.infer<typeof command>;
  try {
    const raw = await readText(request);
    if (raw === 413) return reject(413);
    if (!raw) return reject(400);
    data = command.parse(JSON.parse(raw));
  } catch {
    return reject(400);
  }
  const result =
    data.action === 'login'
      ? await login(data.input)
      : data.action === 'register'
        ? await register(data.input)
        : await logout();
  // No streamed layout or user data. The next document loads the new identity.
  if (result.success) return new Response(null, { status: 204, headers });
  return Response.json(result, {
    status: statusByCode[result.code ?? 'INTERNAL_ERROR'] ?? 500,
    headers: { ...headers, ...(result.retryAfter && { 'Retry-After': String(result.retryAfter) }) },
  });
}
