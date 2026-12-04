import { useEffect, useRef } from 'react';
import * as Updates from 'expo-updates';
import { logger } from '@/lib/logger';

/** Right after launch the user has not started anything worth losing yet. */
export const STARTUP_RELOAD_WINDOW_MS = 8000;

export function shouldApplyUpdateNow(input: {
  pending: boolean;
  sessionReady: boolean;
  elapsedMs: number;
}): boolean {
  if (!input.pending) return false;
  // Still loading or stuck on the "server unavailable" screen: nothing to
  // lose, and the downloaded update may be exactly what fixes it.
  if (!input.sessionReady) return true;
  return input.elapsedMs < STARTUP_RELOAD_WINDOW_MS;
}

/**
 * expo-updates downloads an OTA update at launch but only runs it at the next
 * cold start. Apply it immediately when that cannot interrupt the user, so a
 * fix reaches phones after one launch instead of two. Otherwise it waits for
 * the next launch, as before.
 */
export function useApplyPendingUpdate(sessionReady: boolean): void {
  const { isUpdatePending } = Updates.useUpdates();
  const startedAt = useRef(Date.now());
  const reloading = useRef(false);

  useEffect(() => {
    if (!Updates.isEnabled || reloading.current) return;
    const elapsedMs = Date.now() - startedAt.current;
    if (!shouldApplyUpdateNow({ pending: isUpdatePending, sessionReady, elapsedMs })) return;
    reloading.current = true;
    Updates.reloadAsync().catch((error: unknown) => {
      reloading.current = false;
      logger.warn('Could not apply the downloaded update', error);
    });
  }, [isUpdatePending, sessionReady]);
}
