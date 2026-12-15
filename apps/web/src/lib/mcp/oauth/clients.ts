export type PublicOAuthClientDefinition = {
  readonly id: string;
  readonly name: string;
  readonly redirectUris: readonly string[];
  readonly auth: 'public';
};

export type ConfidentialOAuthClientDefinition = {
  readonly id: string;
  readonly name: string;
  readonly redirectUris: readonly string[];
  readonly auth: 'confidential';
  readonly secretHashEnv: `MCP_OAUTH_${string}_SECRET_HASH`;
};

export type OAuthClientDefinition = PublicOAuthClientDefinition | ConfidentialOAuthClientDefinition;

/**
 * Registered external AI assistant OAuth clients.
 * Keep existing client IDs and exact callback URIs stable so issued grants remain valid.
 */
export const registeredOAuthClients: readonly OAuthClientDefinition[] = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    redirectUris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    auth: 'public',
  },
  {
    id: 'claude',
    name: 'Claude',
    redirectUris: [
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
    ],
    auth: 'public',
  },
  {
    id: 'grok',
    name: 'Grok',
    redirectUris: ['https://grok.com/connectors-oauth-exchange-code/'],
    auth: 'public',
  },
  {
    id: 'grok-bot',
    name: 'Grok Bot',
    redirectUris: ['https://www.cursor.com/agents/mcp/oauth/callback'],
    auth: 'public',
  },
  {
    id: 'muse',
    name: 'Meta Muse',
    redirectUris: [
      'https://muse.ai/api/hatch/oauth/callback',
      'https://agent.meta.ai/api/hatch/oauth/callback',
    ],
    auth: 'public',
  },
];

// Gemini Apps issues app-specific callbacks. Never accept an arbitrary Google path
// from an authorization request.
const geminiApps = {
  id: 'gemini',
  name: 'Gemini Apps',
  auth: 'confidential',
  secretHashEnv: 'MCP_OAUTH_GEMINI_SECRET_HASH',
} as const;
const googleCallback =
  /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[ra]\/[a-zA-Z0-9_~-][a-zA-Z0-9._~-]*$/;

export function isOAuthSecretHash(value: string | undefined): value is string {
  return !!value && /^[a-f0-9]{64}$/.test(value);
}

export function getRegisteredOAuthClients(
  env: NodeJS.ProcessEnv = process.env
): readonly OAuthClientDefinition[] {
  const callbacks = env.MCP_OAUTH_GEMINI_REDIRECT_URIS;
  if (!callbacks || !isOAuthSecretHash(env[geminiApps.secretHashEnv]))
    return registeredOAuthClients;
  const redirectUris = callbacks.split(',').map((uri) => uri.trim());
  if (
    redirectUris.length > 6 ||
    !redirectUris.every((uri) => uri.length <= 2048 && googleCallback.test(uri))
  )
    return registeredOAuthClients;
  return [...registeredOAuthClients, { ...geminiApps, redirectUris }];
}
