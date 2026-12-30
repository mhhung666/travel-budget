import { checkTabAccount } from './sessionChange';
import type { ActionResult, ErrorCode } from '@/actions/types';

/** Preserve action failures for Query's retry/error state, including their code. */
export class ActionQueryError extends Error {
  readonly code?: ErrorCode;

  constructor(error: string, code?: ErrorCode) {
    super(error);
    this.name = 'ActionQueryError';
    this.code = code;
  }
}

/** Even an otherwise reusable cached report must disappear after an access conflict. */
export function reportAccessChanged(error: unknown) {
  return (
    error instanceof ActionQueryError &&
    (error.code === 'RESOURCE_CHANGED' ||
      error.code === 'RESOURCE_GONE' ||
      error.code === 'UNAUTHORIZED' ||
      error.code === 'FORBIDDEN' ||
      error.code === 'NOT_FOUND')
  );
}

// Query records the first failed attempt before any automatic retry finishes.
export function queryAccessChanged(read: { error: unknown; failureReason: unknown }) {
  return reportAccessChanged(read.error) || reportAccessChanged(read.failureReason);
}

export function queryRequiresLogin(read: { error: unknown; failureReason: unknown }) {
  return [read.error, read.failureReason].some(
    (error) => error instanceof ActionQueryError && error.code === 'UNAUTHORIZED'
  );
}

export function unwrapActionResult<T>(result: ActionResult<T>): T {
  if (!result.success) {
    checkTabAccount(result);
    throw new ActionQueryError(result.error, result.code);
  }
  return result.data;
}
