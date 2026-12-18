import { AppState } from 'react-native';
import { focusManager, QueryClient } from '@tanstack/react-query';
import { ApiError } from './client';

/** Retry once for network and server failures; a 4xx (missing, invalid, unauthorized) won't change on retry. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failureCount < 1;
}

/**
 * React Native has no window focus, so TanStack Query never refetches on return to the app by default. Wire it to
 * AppState: stale queries refetch when the app comes back to the foreground. This matters for photos, whose signed
 * URLs expire after an hour; without it, a screen left open in the background keeps showing expired links.
 */
function refetchWhenAppReturns() {
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'));
    return () => subscription.remove();
  });
}

export function createQueryClient() {
  refetchWhenAppReturns();
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        // Photo URLs are signed for an hour; refetching keeps them fresh without caching them as identifiers.
        staleTime: 30_000,
      },
    },
  });
}
