import {
  inboxSchema,
  inboxResultSchema,
  type Inbox,
  type InboxItem,
  type InboxResult,
} from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import type { SessionManager } from '@/api/session';

export const inboxPath = '/me/notifications';
export const badgeKey = (manager: SessionManager, userId?: string) =>
  [manager.api.environment, userId, 'inbox-count', 'v2', manager.getSignInVersion()] as const;

type State = {
  data?: Inbox;
  busy: boolean;
  error?: unknown;
  notice?: 'unavailable' | 'unconfirmed' | 'marked';
};
type Destination = Exclude<InboxResult, { target: 'all' }>;

// Only a foreground, focused, online screen owns summaries. Never write them to
// storage, a persisted mutation queue or the trip query cache.
export class InboxSession {
  private account: string;
  private version: number;
  private state: State = { busy: false };
  private listeners = new Set<() => void>();
  private lifetime?: AbortController;
  constructor(
    private manager: SessionManager,
    private available: () => boolean,
    private captureAccess: () => (tripId: string) => void
  ) {
    this.account = manager.getSnapshot().user?.id ?? '';
    this.version = manager.getSignInVersion();
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  start() {
    this.lifetime?.abort();
    this.lifetime = new AbortController();
    this.state = { busy: false };
    void this.refresh();
  }
  stop() {
    this.lifetime?.abort();
    this.state = { busy: false };
  }
  private current(signal?: AbortSignal): signal is AbortSignal {
    return (
      !!signal &&
      !signal.aborted &&
      this.available() &&
      this.manager.getSignInVersion() === this.version &&
      this.manager.getSnapshot().status === 'signedIn' &&
      this.manager.getSnapshot().user?.id === this.account
    );
  }
  private publish(state: State) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
  }

  async refresh(notice?: State['notice']) {
    const signal = this.lifetime?.signal;
    if (!this.current(signal) || this.state.busy) return;
    this.publish({ busy: true, notice, data: this.state.data });
    try {
      const data = await this.manager.requestAs(this.account, inboxPath, inboxSchema, { signal });
      if (this.current(signal)) this.publish({ data, busy: false, notice });
    } catch (error) {
      if (this.current(signal)) this.publish({ error, busy: false, notice });
    }
  }

  async mark(item: InboxItem | 'all', open: (target: Destination) => void) {
    const signal = this.lifetime?.signal;
    const data = this.state.data;
    if (!this.current(signal) || this.state.busy || !data?.items.length) return;
    if (item !== 'all' && !data.items.includes(item)) return;
    const check = this.captureAccess();
    const beforeSend = () => {
      if (!this.current(signal)) throw new ApiError('CANCELLED');
      if (item !== 'all' && item.tripId) check(item.tripId);
    };
    this.publish({ busy: true });
    let notice: State['notice'];
    try {
      const result = await this.manager.requestAs(this.account, inboxPath, inboxResultSchema, {
        method: 'PATCH',
        body:
          item === 'all'
            ? { action: 'all', throughId: data.items[0].id }
            : { action: 'open', id: item.id },
        signal,
        beforeSend,
      });
      beforeSend();
      if (item === 'all' && result.target === 'all') notice = 'marked';
      else if (
        item !== 'all' &&
        result.target !== 'all' &&
        (result.target === 'friends' ? item.tripId === null : result.tripId === item.tripId)
      ) {
        open(result);
        return;
      } else notice = 'unconfirmed';
    } catch (error) {
      notice =
        error instanceof ApiError &&
        (error.status === 404 || error.status === 403 || error.code === 'CANCELLED')
          ? 'unavailable'
          : 'unconfirmed';
    }
    if (!this.current(signal)) return;
    this.publish({ busy: false, notice });
    await this.refresh(notice);
  }
}
