import { oauthConfig, scopes, noStore } from '@/lib/mcp/oauth/config';

export function GET() {
  const config = oauthConfig();
  if (!config) return new Response(null, { status: 404, headers: noStore });
  const { issuer } = config;
  return Response.json(
    {
      issuer,
      authorization_endpoint: issuer + '/oauth/authorize',
      token_endpoint: issuer + '/oauth/token',
      revocation_endpoint: issuer + '/oauth/revoke',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      revocation_endpoint_auth_methods_supported: [
        'none',
        'client_secret_basic',
        'client_secret_post',
      ],
      scopes_supported: [...scopes, 'offline_access'],
      authorization_response_iss_parameter_supported: true,
    },
    { headers: noStore }
  );
}
