import { readText } from '@/lib/mcp/body';
import { noStore, oauthConfig } from '@/lib/mcp/oauth/config';
import { OAuthDiagnostic } from '@/lib/mcp/oauth/diagnostics';
import { museRegistration, registerMuse } from '@/lib/mcp/oauth/registration';

export async function POST(request: Request) {
  const trace = new OAuthDiagnostic('register');
  const config = oauthConfig();
  const client = config && museRegistration(config);
  if (!client) return new Response(null, { status: 404, headers: noStore });

  function failure(error: string, status = 400) {
    trace.record(status, error);
    return Response.json({ error }, { status, headers: noStore });
  }
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return failure('invalid_client_metadata', 415);

  let input: unknown;
  try {
    const body = await readText(request);
    if (body === 413) return failure('invalid_client_metadata', 413);
    if (!body) return failure('invalid_client_metadata');
    input = JSON.parse(body);
  } catch {
    return failure('invalid_client_metadata');
  }
  const result = registerMuse(client, input);
  if (result.error) return failure(result.error);
  trace.clientId = result.client_id;
  trace.record(201);
  return Response.json(result, { status: 201, headers: noStore });
}
