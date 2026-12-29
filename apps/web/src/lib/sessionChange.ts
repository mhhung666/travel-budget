import type { ActionResult } from '@/actions/types';

const signal = 'travel-budget:session-changed';

/** A storage event goes only to other tabs. Neither the signal nor the
 * temporary value contains an account, token or session state. */
export function announceSessionChange() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(signal, 'changed');
    window.localStorage.removeItem(signal);
  } catch {
    // A browser can block storage. Server checks still reject a stale tab.
  }
}

/** Retire this document too, so an already scheduled cache flush cannot
 * recreate private data while the account is being removed from storage. */
export function retireSessionDocuments() {
  announceSessionChange();
  window.dispatchEvent(new Event(signal));
}

export function onSessionChange(listener: () => void) {
  const otherTab = (event: StorageEvent) => {
    if (event.key === signal && event.newValue === 'changed') listener();
  };
  window.addEventListener('storage', otherTab);
  window.addEventListener(signal, listener);
  return () => {
    window.removeEventListener('storage', otherTab);
    window.removeEventListener(signal, listener);
  };
}

// A suspended tab can miss the storage event. An explicit account mismatch
// should retire this document only, never the new login in the other tab.
export function checkTabAccount<T extends ActionResult<unknown>>(result: T): T {
  if (
    !result.success &&
    result.code === 'UNAUTHORIZED' &&
    result.error === 'ACCOUNT_CHANGED' &&
    typeof window !== 'undefined'
  )
    window.dispatchEvent(new Event(signal));
  return result;
}
