'use client';

import { createContext, useContext } from 'react';

// This identity belongs to the server-rendered document, not a mutable
// current-user query. An anonymous tab sends an empty account.
export const PrivateScopeContext = createContext('');

export function useExpectedAccount() {
  const scope = useContext(PrivateScopeContext);
  return scope.startsWith('user:') ? scope.slice('user:'.length) : '';
}
