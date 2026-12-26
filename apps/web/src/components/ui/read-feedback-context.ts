'use client';

import { createContext } from 'react';

/** A dialog must never put its retry button behind its own overlay. */
export type ReadNotice = { kind: 'missing' } | { kind: 'stale'; retry: () => void };
export const ReadFeedbackContext = createContext<((notice: ReadNotice) => () => void) | null>(null);
