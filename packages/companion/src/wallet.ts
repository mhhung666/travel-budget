import {
  TICKET_LIFETIME,
  sameTicket,
  ticketFileMatches,
  ticketSchema,
  ticketViewSchema,
  ticketWalletSchema,
  type Ticket,
  type TicketView,
  type TicketWallet,
} from '@travel-budget/contracts';

type FileInfo = Ticket['files'][number];

// All operations are scoped to one environment/account/trip. Adapters encrypt
// each value separately with its full path as authenticated additional data.
export interface TicketStorage {
  nonce(): string;
  keys(): Promise<string[]>;
  read(name: string): Promise<Uint8Array>;
  put(name: string, bytes: Uint8Array): Promise<void>;
  remove(names: string[]): Promise<void>;
}
export interface TicketSource {
  tripId: string;
  list(signal: AbortSignal): Promise<TicketWallet>;
  file(activity: string, file: string, signal: AbortSignal): Promise<TicketView>;
  download(url: string, file: FileInfo, signal: AbortSignal): Promise<Uint8Array>;
}

export class TicketDenied extends Error {}
export class TicketOffline extends Error {}

type Copy = { ticket: Ticket; expires: number; key: string };
export type WalletSnapshot = {
  status: 'loading' | 'ready' | 'offline' | 'denied' | 'failed';
  items: Ticket[];
  copies: ReadonlyMap<string, Copy>;
  canSuggest?: boolean;
  busy?: string;
  issue?: 'storage' | 'file' | 'changed';
  preview?: { file: FileInfo; bytes: Uint8Array; activityId: string };
};
const empty = (): WalletSnapshot => ({ status: 'loading', items: [], copies: new Map() });
const encoder = new TextEncoder();

async function erase(store: TicketStorage, key: string) {
  await store.remove(
    (await store.keys()).filter((name) => name === key || name.startsWith(key + '.'))
  );
}

async function localCopies(store: TicketStorage, items: Ticket[] | undefined, signal: AbortSignal) {
  const copies = new Map<string, Copy>();
  const keys = new Set(await store.keys());
  for (const key of [...keys].sort().reverse()) {
    if (signal.aborted) break;
    const parts = key.split('.');
    if (parts.length !== 3) continue;
    const [id, stamp] = parts;
    const expires = Number(stamp);
    const current = items?.find((t) => t.activityId === id);
    const now = Date.now();
    if (
      !copies.has(id) &&
      Number.isSafeInteger(expires) &&
      now < expires &&
      expires <= now + TICKET_LIFETIME &&
      (!items || current)
    ) {
      try {
        const ticket = ticketSchema.parse(
          JSON.parse(new TextDecoder().decode(await store.read(key)))
        );
        if (
          ticket.activityId === id &&
          (!current || sameTicket(current, ticket)) &&
          ticket.files.every((file) => keys.has(key + '.' + file.id))
        ) {
          copies.set(id, { ticket, expires, key });
          continue;
        }
      } catch {
        // Missing key, bad MAC, or stale schema. Never render an unverified copy.
      }
    }
    await erase(store, key);
  }
  // A killed process may leave encrypted files without a committed manifest.
  const abandoned = [...keys].filter((name) => {
    const [id, stamp, nonce, file] = name.split('.');
    return file && !keys.has([id, stamp, nonce].join('.')) && Number(stamp) <= Date.now();
  });
  if (abandoned.length) await store.remove(abandoned);
  return copies;
}

// Privacy and cancellation logic is identical on every platform. The caller
// revalidates on foreground/reconnect and closes on unmount or identity change.
export class TicketSession {
  private state = empty();
  private listeners = new Set<() => void>();
  private task = new AbortController();
  private readonly source: TicketSource;
  private readonly store: TicketStorage;
  constructor(source: TicketSource, store: TicketStorage) {
    this.source = source;
    this.store = store;
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(next: WalletSnapshot) {
    this.state = next;
    this.listeners.forEach((notify) => notify());
  }
  private begin() {
    this.task.abort();
    this.task = new AbortController();
    return this.task.signal;
  }
  close = () => {
    this.task.abort();
    this.publish(empty());
  };
  hide = () => this.publish({ ...this.state, preview: undefined });
  private async deny(signal: AbortSignal) {
    if (signal.aborted) return;
    this.publish({ ...empty(), status: 'denied' });
    try {
      await this.store.remove(await this.store.keys());
    } catch {
      /* Already hidden; storage may be unavailable. */
    }
  }
  private async bookings(signal: AbortSignal) {
    const list = ticketWalletSchema.parse(await this.source.list(signal));
    if (list.tripId !== this.source.tripId) throw new TicketDenied();
    return list;
  }
  async refresh(online: boolean) {
    const signal = this.begin();
    this.publish(empty());
    let list: TicketWallet | undefined;
    if (online) {
      try {
        list = await this.bookings(signal);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof TicketDenied) return this.deny(signal);
        if (!(error instanceof TicketOffline)) {
          this.publish({ ...empty(), status: 'failed' });
          return;
        }
      }
    }
    if (signal.aborted) return;
    const items = list?.items;
    let copies = new Map<string, Copy>();
    let issue: WalletSnapshot['issue'];
    try {
      copies = await localCopies(this.store, items, signal);
    } catch {
      issue = 'storage';
    }
    if (!signal.aborted)
      this.publish({
        items: items ?? [...copies.values()].map((copy) => copy.ticket),
        copies,
        status: items ? 'ready' : 'offline',
        canSuggest: list?.canSuggest,
        issue,
      });
  }
  private async download(ticket: Ticket, file: FileInfo, signal: AbortSignal) {
    const view = ticketViewSchema.parse(await this.source.file(ticket.activityId, file.id, signal));
    if (
      signal.aborted ||
      view.activityId !== ticket.activityId ||
      view.id !== file.id ||
      view.expiresAt <= Date.now() ||
      view.contentType !== file.contentType ||
      view.size !== file.size
    )
      throw new Error('STALE');
    const bytes = await this.source.download(view.url, file, signal);
    if (!ticketFileMatches(file, bytes)) throw new Error('INVALID_FILE');
    return bytes;
  }
  async preview(id: string, fileId: string) {
    const ticket = this.state.items.find((row) => row.activityId === id);
    const file = ticket?.files.find((row) => row.id === fileId);
    if (!ticket || !file || this.state.busy) return;
    const signal = this.begin();
    this.publish({ ...this.state, busy: id, issue: undefined, preview: undefined });
    try {
      const copy = this.state.copies.get(id);
      let bytes: Uint8Array;
      if (copy) {
        if (copy.expires <= Date.now()) return this.refresh(this.state.status === 'ready');
        bytes = await this.store.read(copy.key + '.' + fileId);
        if (copy.expires <= Date.now() || !ticketFileMatches(file, bytes))
          throw new Error('INVALID_COPY');
      } else {
        if (this.state.status !== 'ready') throw new TicketOffline();
        bytes = await this.download(ticket, file, signal);
      }
      if (!signal.aborted)
        this.publish({ ...this.state, busy: undefined, preview: { activityId: id, file, bytes } });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof TicketDenied) return this.deny(signal);
      this.publish({ ...this.state, busy: undefined, issue: 'file' });
    }
  }
  async forget(id: string) {
    const copy = this.state.copies.get(id);
    if (!copy || this.state.busy) return;
    const signal = this.begin();
    this.publish({ ...this.state, busy: id, issue: undefined, preview: undefined });
    try {
      await erase(this.store, copy.key);
      const copies = new Map(this.state.copies);
      copies.delete(id);
      if (!signal.aborted)
        this.publish({
          ...this.state,
          copies,
          busy: undefined,
          items:
            this.state.status === 'offline'
              ? this.state.items.filter((item) => item.activityId !== id)
              : this.state.items,
        });
    } catch {
      if (!signal.aborted) this.publish({ ...this.state, busy: undefined, issue: 'storage' });
    }
  }
  async save(id: string) {
    const ticket = this.state.items.find((row) => row.activityId === id);
    if (!ticket || this.state.status !== 'ready' || this.state.busy || this.state.copies.has(id))
      return;
    const signal = this.begin();
    this.publish({ ...this.state, busy: id, issue: undefined });
    let key = '';
    let issue: WalletSnapshot['issue'] = 'storage';
    try {
      const expires = Date.now() + TICKET_LIFETIME;
      key = [id, expires, this.store.nonce()].join('.');
      // Fetch one file at a time. A partial download must never look ready offline.
      for (const file of ticket.files) {
        issue = 'file';
        const bytes = await this.download(ticket, file, signal);
        if (signal.aborted) throw new Error('STALE');
        issue = 'storage';
        await this.store.put(key + '.' + file.id, bytes);
        if (signal.aborted) throw new Error('STALE');
      }
      issue = 'changed';
      const latest = (await this.bookings(signal)).items.find((row) => row.activityId === id);
      if (signal.aborted || !latest || !sameTicket(ticket, latest)) throw new Error('STALE');
      issue = 'storage';
      await this.store.put(key, encoder.encode(JSON.stringify(ticket)));
      if (signal.aborted) throw new Error('STALE');
      const copies = new Map(this.state.copies).set(id, { ticket, expires, key });
      this.publish({ ...this.state, busy: undefined, copies });
    } catch (error) {
      if (key) await erase(this.store, key).catch(() => {});
      if (signal.aborted) return;
      if (error instanceof TicketDenied) return this.deny(signal);
      if (issue === 'changed') {
        await this.refresh(true);
        if (this.state.status === 'ready') this.publish({ ...this.state, issue });
        return;
      }
      this.publish({ ...this.state, busy: undefined, issue });
    }
  }
}
