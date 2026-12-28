import type {} from '@serwist/next/typings';
import { logger } from '@/lib/logger';

// Serwist injects its instance before Next starts. Keep its default window-load
// timing, but handle denied storage or a failed script download on this page.
void window.serwist?.register().catch((error: unknown) => {
  logger.warn('Service worker registration failed', {
    name: error instanceof DOMException || error instanceof Error ? error.name : 'UnknownError',
  });
});
