import { currencyPreferenceSchema, ledgerCapabilitiesSchema } from '@travel-budget/contracts';
import { ApiError } from '@/api/client';
import type { SessionManager } from '@/api/session';

const path = '/me/currency-preference';

type State = {
  current?: string;
  codes: readonly string[];
  busy?: 'loading' | 'saving';
  saved?: boolean;
  uncertain?: boolean;
  error?: unknown;
};

/** Online, per sign-in only. Never queue a write or persist the account preference on this device. */
export class CurrencyPreferenceEditor {
  private state: State = { codes: [] };
  private listeners = new Set<() => void>();
  private readonly accountId: string;
  private readonly version: number;
  private active = true;

  constructor(
    private manager: SessionManager,
    private available: () => boolean
  ) {
    this.accountId = manager.getSnapshot().user?.id ?? '';
    this.version = manager.getSignInVersion();
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  dispose() {
    this.active = false;
  }
  private current() {
    const session = this.manager.getSnapshot();
    return (
      this.active &&
      this.manager.getSignInVersion() === this.version &&
      session.status === 'signedIn' &&
      session.user?.id === this.accountId
    );
  }
  private set(patch: Partial<State>) {
    if (!this.current()) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  private guard = () => {
    if (!this.current()) throw new ApiError('CANCELLED');
    if (!this.available()) throw new ApiError('PROFILE_OFFLINE');
  };

  async read() {
    if (!this.current() || this.state.busy) return;
    this.set({ busy: 'loading', error: undefined, saved: false });
    try {
      this.guard();
      const [preference, capabilities] = await Promise.all([
        this.manager.requestAs(this.accountId, path, currencyPreferenceSchema, {
          beforeSend: this.guard,
        }),
        this.manager.requestAs(this.accountId, '/capabilities', ledgerCapabilitiesSchema, {
          beforeSend: this.guard,
        }),
      ]);
      // nonTwdCreationEnabled only controls trip creation, never report units.
      const codes = [...new Set(capabilities.supportedBaseCurrencies)];
      if (!codes.length) throw new ApiError('INVALID_RESPONSE');
      this.set({ current: preference.preferredCurrency, codes, uncertain: false });
    } catch (error) {
      this.set({ error, codes: [] });
    } finally {
      this.set({ busy: undefined });
    }
  }

  async choose(preferredCurrency: string) {
    const { busy, uncertain, current, codes } = this.state;
    if (
      !this.current() ||
      busy ||
      uncertain ||
      !current ||
      current === preferredCurrency ||
      !codes.includes(preferredCurrency)
    )
      return;
    const body = currencyPreferenceSchema.parse({ preferredCurrency });
    this.set({ busy: 'saving', error: undefined, saved: false });
    let sent = false;
    try {
      this.guard();
      const result = await this.manager.requestAs(this.accountId, path, currencyPreferenceSchema, {
        method: 'PATCH',
        body,
        beforeSend: () => {
          this.guard();
          sent = true;
        },
      });
      this.set({ current: result.preferredCurrency, saved: true });
    } catch (error) {
      const rejected =
        error instanceof ApiError &&
        ['VALIDATION_ERROR', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED', 'PROFILE_OFFLINE'].includes(
          error.code
        );
      // A lost response may still mean the server wrote the value. Only a new GET unlocks selection.
      this.set({ error, uncertain: sent && !rejected });
    } finally {
      this.set({ busy: undefined });
    }
  }
}
