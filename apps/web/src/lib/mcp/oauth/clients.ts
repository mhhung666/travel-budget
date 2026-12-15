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
    id: 'gemini-enterprise',
    name: 'Gemini Enterprise',
    redirectUris: ['https://vertexaisearch.cloud.google.com/oauth-redirect'],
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

export function getRegisteredOAuthClients(): readonly OAuthClientDefinition[] {
  return registeredOAuthClients;
}
