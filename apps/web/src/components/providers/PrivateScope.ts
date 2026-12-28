'use client';

import { createContext, useContext } from 'react';
import type { QueryClient } from '@tanstack/react-query';

// This identity belongs to the server-rendered document, not a mutable
// current-user query. An anonymous tab sends an empty account.
export const PrivateScopeContext = createContext('');

function accountFromScope(scope: string) {
  return scope.startsWith('user:') ? scope.slice('user:'.length) : '';
}

export function useExpectedAccount() {
  return accountFromScope(useContext(PrivateScopeContext));
}

// Background refreshes can run without a mounted component. Never pick up
// the replacement account from a mutable profile query or a shared cookie.
const accounts = new WeakMap<QueryClient, string>();

export function bindQueryAccount(client: QueryClient, scope: string) {
  accounts.set(client, accountFromScope(scope));
}

export function expectedQueryAccount(client: QueryClient) {
  return accounts.get(client) ?? '';
}
