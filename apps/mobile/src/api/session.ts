import { z } from 'zod';
import { ApiClient, ApiError, checkAborted, type RequestOptions } from './client';
import { sessionSchema, type Session, type User } from './contracts';

export interface CredentialStore {
  get(): Promise<string | null>;
  set(token: string, user?: User): Promise<void>;
  getLocalUser?(): Promise<User | null>;
  clear(): Promise<void>;
}
export type AuthState = {
  status: 'loading' | 'signedOut' | 'signedIn' | 'local' | 'error';
  user: User | null;
  error?: unknown;
  /** Volatile login feedback, scoped to this sign-out and never stored with credentials. */
  passwordChange?: { outcome: 'changed' | 'unknown'; username: string };
};

/** Tokens live here, never in React Query. One refresh per client, guarded against account races. */
export class SessionManager {
  private session: Session | null = null;
  private revision = 0;
  private identityRevision = 0;
  private refreshFlight: Promise<void> | null = null;
  private refreshRevision = 0;
  private restoreFlight: Promise<void> | null = null;
  private logoutFlight: Promise<void> | null = null;
  private logoutRevision = 0;
  private storageQueue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private state: AuthState = { status: 'loading', user: null };
  constructor(
    public readonly api: ApiClient,
    private store: CredentialStore,
    private clearPrivateData: () => Promise<void>
  ) {}
  getSnapshot = () => this.state;
  /** Changes on sign-in/invalidation, but not a token refresh of the same session. */
  getSignInVersion = () => this.revision;
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };
  private publish(state: AuthState) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
  private storage<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.storageQueue.then(operation, operation);
    this.storageQueue = result.catch(() => {});
    return result;
  }
  private async accept(
    session: Session,
    revision: number,
    identityRevision = this.identityRevision
  ) {
    if (revision !== this.revision) throw new ApiError('CANCELLED');
    try {
      await this.storage(async () => {
        if (revision !== this.revision) throw new ApiError('CANCELLED');
        // A refresh started before profile confirmation may carry the old name. Keep the newer
        // self-profile while accepting the newly rotated credentials, in the same atomic envelope.
        if (identityRevision !== this.identityRevision && this.session?.user.id === session.user.id)
          session = { ...session, user: this.session.user };
        await this.store.set(session.refreshToken, session.user);
        if (revision === this.revision) {
          if (
            identityRevision !== this.identityRevision &&
            this.session?.user.id === session.user.id
          )
            session = { ...session, user: this.session.user };
          this.session = session;
        }
      });
    } catch (error) {
      throw error instanceof ApiError ? error : new ApiError('STORAGE');
    }
    if (revision !== this.revision) throw new ApiError('CANCELLED');
    this.publish({ status: 'signedIn', user: this.session!.user });
  }
  /** Update only self identity, retaining the current token even if a rotation is in flight. */
  async updateUser(user: User, revision: number) {
    const current = () => revision === this.revision && this.session?.user.id === user.id;
    if (!current()) throw new ApiError('CANCELLED');
    this.identityRevision++;
    this.session = { ...this.session!, user };
    this.publish({ status: 'signedIn', user });
    try {
      await this.storage(async () => {
        if (!current()) throw new ApiError('CANCELLED');
        // Read tokens/user inside the storage queue, never write a captured refresh token.
        await this.store.set(this.session!.refreshToken, this.session!.user);
      });
    } catch (error) {
      if (!current()) throw new ApiError('CANCELLED');
      throw error instanceof ApiError ? error : new ApiError('STORAGE');
    }
    if (!current()) throw new ApiError('CANCELLED');
  }
  private revoke(refreshToken: string) {
    return this.api.request('/auth/logout', z.object({ loggedOut: z.literal(true) }), {
      method: 'POST',
      body: { refreshToken },
    });
  }
  private async invalidate(error?: unknown, passwordChange?: AuthState['passwordChange']) {
    const revision = ++this.revision;
    this.session = null;
    this.publish({ status: 'loading', user: null });
    let cacheFailed = false;
    try {
      await this.clearPrivateData();
    } catch {
      cacheFailed = true;
    }
    try {
      await this.storage(() =>
        revision === this.revision ? this.store.clear() : Promise.resolve()
      );
      if (revision !== this.revision) return;
      if (cacheFailed) throw new ApiError('STORAGE');
      this.publish({
        status: 'signedOut',
        user: null,
        ...(error ? { error } : {}),
        ...(passwordChange ? { passwordChange } : {}),
      });
    } catch {
      if (revision !== this.revision) return;
      this.publish({ status: 'error', user: null, error: new ApiError('STORAGE') });
      throw new ApiError('STORAGE');
    }
  }
  restore(): Promise<void> {
    if (this.restoreFlight) return this.restoreFlight;
    const revision = this.revision;
    this.restoreFlight = (async () => {
      if (this.state.status !== 'local') this.publish({ status: 'loading', user: null });
      let localUser: User | null = null;
      try {
        const token = await this.storage(() => this.store.get());
        if (revision !== this.revision) return;
        if (!token) {
          this.publish({ status: 'signedOut', user: null });
          return;
        }
        localUser = await this.storage(() => this.store.getLocalUser?.() ?? Promise.resolve(null));
        if (revision !== this.revision) return;
        await this.refresh(token, localUser?.id);
      } catch (error) {
        if (revision === this.revision && this.state.status !== 'signedOut')
          this.publish(
            localUser && error instanceof ApiError && ['NETWORK', 'TIMEOUT'].includes(error.code)
              ? { status: 'local', user: localUser, error }
              : { status: 'error', user: null, error }
          );
      } finally {
        this.restoreFlight = null;
      }
    })();
    return this.restoreFlight;
  }
  async login(username: string, password: string) {
    const revision = ++this.revision;
    this.session = null;
    this.publish({ status: 'signedOut', user: null });
    await this.clearPrivateData();
    const session = await this.api.request('/auth/login', sessionSchema, {
      method: 'POST',
      body: { username, password },
    });
    try {
      await this.accept(session, revision);
    } catch (error) {
      // If secure persistence fails, do not leave a usable untracked device session behind.
      await this.revoke(session.refreshToken).catch(() => {});
      throw error instanceof ApiError ? error : new ApiError('STORAGE');
    }
  }
  private refresh(token = this.session?.refreshToken, localAccountId?: string): Promise<void> {
    if (this.refreshFlight && this.refreshRevision === this.revision) return this.refreshFlight;
    if (!token) return Promise.reject(new ApiError('UNAUTHORIZED', 401));
    const revision = this.revision;
    this.refreshRevision = revision;
    const expectedUser = this.session?.user.id ?? localAccountId;
    const identityRevision = this.identityRevision;
    this.refreshFlight = (async () => {
      try {
        let session: Session;
        try {
          session = await this.api.request('/auth/refresh', sessionSchema, {
            method: 'POST',
            body: { refreshToken: token },
          });
        } catch (error) {
          if (revision !== this.revision) throw new ApiError('CANCELLED');
          // Preserve authentication/transport details, but never present this as a rejection of
          // the resource request that needed the refresh (especially a pending expense write).
          if (error instanceof ApiError)
            throw new ApiError(error.code, error.status, error.retryAfter, 'refresh');
          throw error;
        }
        if (expectedUser && session.user.id !== expectedUser)
          throw new ApiError('UNAUTHORIZED', 401);
        try {
          await this.accept(session, revision, identityRevision);
        } catch (error) {
          // Rotation has consumed the saved token. Never keep using or restoring it.
          try {
            if (revision === this.revision) await this.invalidate(error);
          } finally {
            await this.revoke(session.refreshToken).catch(() => {});
          }
          throw error;
        }
      } catch (error) {
        if (revision === this.revision && error instanceof ApiError && error.status === 401)
          await this.invalidate(error);
        throw error;
      } finally {
        if (this.refreshRevision === revision) this.refreshFlight = null;
      }
    })();
    return this.refreshFlight;
  }
  async request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: Omit<RequestOptions, 'accessToken'> & { retryAuthentication?: boolean } = {}
  ): Promise<T> {
    const { retryAuthentication = true, ...requestOptions } = options;
    const revision = this.revision;
    const accessToken = this.session?.accessToken;
    if (!accessToken) throw new ApiError('UNAUTHORIZED', 401);
    const run = () =>
      this.api.request(path, schema, { ...requestOptions, accessToken: this.session?.accessToken });
    // An answer, whether data or an error, that arrives after the sign-in changed belongs to a
    // session that is gone. It must not reach the caller as if it described the current one: a late
    // 400 would otherwise look like proof that a saved request was never written.
    const sameSignIn = () => {
      if (revision !== this.revision) throw new ApiError('CANCELLED');
    };
    try {
      const data = await run();
      sameSignIn();
      return data;
    } catch (error) {
      sameSignIn();
      if (!(error instanceof ApiError) || error.status !== 401 || !retryAuthentication) throw error;
      checkAborted(options.signal);
      // A late 401 for the previous access token reuses the already-refreshed session.
      if (this.session?.accessToken === accessToken) await this.refresh();
      checkAborted(options.signal);
      sameSignIn();
      try {
        const data = await run();
        sameSignIn();
        return data;
      } catch (retryError) {
        sameSignIn();
        if (retryError instanceof ApiError && retryError.status === 401)
          await this.invalidate(retryError);
        throw retryError;
      }
    }
  }
  /**
   * `request` for work that belongs to one account, such as a saved expense request. It runs only
   * while that account is signed in; after a switch (or sign-out) it fails before any network call,
   * so one account's request is never sent with another account's token.
   */
  requestAs<T>(
    userId: string,
    path: string,
    schema: z.ZodType<T>,
    options: Omit<RequestOptions, 'accessToken'> & { retryAuthentication?: boolean } = {}
  ): Promise<T> {
    if (!this.session) return Promise.reject(new ApiError('UNAUTHORIZED', 401));
    if (this.session.user.id !== userId) return Promise.reject(new ApiError('CANCELLED'));
    return this.request(path, schema, options);
  }
  /** End this captured login locally after credential change. Leaves durable drafts/journals intact. */
  async endCredentialSession(version: number, outcome: 'changed' | 'unknown') {
    if (version !== this.revision || !this.session) throw new ApiError('CANCELLED');
    await this.invalidate(undefined, { outcome, username: this.session.user.username });
  }
  logout(): Promise<void> {
    if (this.logoutFlight && this.logoutRevision === this.revision) return this.logoutFlight;
    const revision = this.revision;
    this.logoutRevision = revision;
    this.logoutFlight = (async () => {
      try {
        // Wait for rotation before revoking; network failures retain the session for explicit retry.
        if (this.refreshRevision === revision) await this.refreshFlight?.catch(() => {});
        if (revision !== this.revision) return;
        const token = this.session?.refreshToken ?? (await this.storage(() => this.store.get()));
        if (revision !== this.revision) return;
        if (token) {
          try {
            await this.revoke(token);
          } catch (error) {
            if (!(error instanceof ApiError) || error.status !== 401) throw error;
          }
        }
        if (revision === this.revision) await this.invalidate();
      } finally {
        if (this.logoutRevision === revision) this.logoutFlight = null;
      }
    })();
    return this.logoutFlight;
  }
}
