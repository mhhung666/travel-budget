import { randomUUID } from 'node:crypto';
import { logger } from '@/lib/logger';

type Operation = 'register' | 'token' | 'code' | 'upgrade' | 'refresh' | 'revoke' | 'access';
type RefreshPhase =
  'connect' | 'rateLimit' | 'verify' | 'grant' | 'user' | 'rotate' | 'revoke' | 'sign' | 'response';
type Reason =
  | 'invalid_config'
  | 'origin_denied'
  | 'scope_upgrade_required'
  | 'missing_bearer'
  | 'invalid_token'
  | 'expired_token'
  | 'client_mismatch'
  | 'grant_inactive'
  | 'registration_changed'
  | 'invalid_scopes'
  | 'user_unavailable'
  | 'auth_version_changed'
  | 'family_mismatch'
  | 'generation_mismatch'
  | 'upgrade_unavailable'
  | 'offline_not_granted'
  | 'scope_mismatch'
  | 'code_binding_mismatch'
  | 'stale_generation'
  | 'rotation_conflict'
  | 'grant_changed'
  | 'rate_limited'
  | 'unavailable';

// One instance per HTTP request. Never retain the request, credentials or raw errors.
export class OAuthDiagnostic {
  readonly requestId = randomUUID();
  readonly startedAt = Date.now();
  clientId?: string;
  grantId?: string;
  tokenGeneration?: number;
  grantGeneration?: number;
  issuedGeneration?: number;
  expiresIn?: number;
  refreshIssued?: boolean;
  familyRevoked?: boolean;
  reason?: Reason;
  firstTokenRequest?: boolean;
  private timingsMs?: Partial<Record<RefreshPhase, number>>;
  private phase?: RefreshPhase;
  private phaseStart = 0;

  constructor(public operation: Operation) {}

  // Rotation is sequential. Close the current phase even on an early return or DB error.
  refreshPhase(next?: RefreshPhase) {
    if (this.operation !== 'refresh') return;
    const now = performance.now();
    if (this.phase) {
      this.timingsMs ??= {};
      this.timingsMs[this.phase] = Math.round(now - this.phaseStart);
    }
    this.phase = next;
    this.phaseStart = now;
  }

  record(status: number, error?: string) {
    this.refreshPhase();
    logger.info('MCP OAuth', {
      requestId: this.requestId,
      durationMs: Date.now() - this.startedAt,
      operation: this.operation,
      status,
      error,
      reason: this.reason,
      clientId: this.clientId,
      grantId: this.grantId,
      tokenGeneration: this.tokenGeneration,
      grantGeneration: this.grantGeneration,
      issuedGeneration: this.issuedGeneration,
      expiresIn: this.expiresIn,
      refreshIssued: this.refreshIssued,
      familyRevoked: this.familyRevoked,
      ...(this.timingsMs && {
        timingsMs: this.timingsMs,
        firstTokenRequest: this.firstTokenRequest,
        region: process.env.VERCEL_REGION,
      }),
    });
  }
}

export function rejected(trace: OAuthDiagnostic | undefined, reason: Reason) {
  if (trace) trace.reason = reason;
  return null;
}
