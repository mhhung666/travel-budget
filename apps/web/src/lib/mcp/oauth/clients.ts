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
