import { oauthConfig, scopes, noStore } from '@/lib/mcp/oauth/config';

export function GET() {
  const config = oauthConfig();
  if (!config) return new Response(null, { status: 404, headers: noStore });
  return Response.json(
    {
      resource: config.resource,
      authorization_servers: [config.issuer],
      scopes_supported: scopes,
      bearer_methods_supported: ['header'],
    },
    { headers: noStore }
  );
}
