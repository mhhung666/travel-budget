import { z } from 'zod';
import { scopes, type Client, type OAuthConfig } from './config';

// Only Muse can use this registration profile. Adding another static client
// must not implicitly enable dynamic registration for it.
export function museRegistration(config: OAuthConfig) {
  return config.clients.find((client) => client.id === 'muse' && !client.secretHash);
}

const callbacks = z
  .array(z.string().min(1).max(2048))
  .min(1)
  .max(10)
  .refine((uris) => new Set(uris).size === uris.length);

const metadata = z.object({
  redirect_uris: callbacks,
  client_id: z.never().optional(),
  client_secret: z.never().optional(),
  software_statement: z.never().optional(),
  token_endpoint_auth_method: z.literal('none').optional(),
  grant_types: z
    .array(z.enum(['authorization_code', 'refresh_token']))
    .max(2)
    .refine((types) => types.includes('authorization_code') && new Set(types).size === types.length)
    .optional(),
  response_types: z.tuple([z.literal('code')]).optional(),
  scope: z
    .string()
    .max(1024)
    .refine((value) => value.split(' ').every((s) => scopes.includes(s) || s === 'offline_access'))
    .optional(),
});

// RFC 7591 §3.2.1 permits a shared identifier for instances of the same
// public client. Return its canonical registration, never caller-supplied
// branding or URLs. No registration can change the allowlist or issue a grant.
export function registerMuse(client: Client, input: unknown) {
  const parsed = metadata.safeParse(input);
  if (!parsed.success) {
    const invalidUri = parsed.error.issues.some((issue) => issue.path[0] === 'redirect_uris');
    return { error: invalidUri ? 'invalid_redirect_uri' : 'invalid_client_metadata' } as const;
  }
  if (parsed.data.redirect_uris.some((uri) => !client.redirectUris.includes(uri))) {
    return { error: 'invalid_redirect_uri' } as const;
  }
  return {
    client_id: client.id,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    ...(parsed.data.scope && { scope: parsed.data.scope }),
  } as const;
}
