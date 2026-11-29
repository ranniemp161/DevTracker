'use client';

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ApiError } from './api';
import { fetchIntoCache, readCache, revalidate, subscribeCache, type Loader } from './api-cache';

export interface QueryState<T> {
  data: T | undefined;
  error: ApiError | undefined;
  /** True only while nothing is cached for the path yet. */
  loading: boolean;
  /** Re-fetches; existing data stays visible until the new response arrives. */
  reload: () => void;
}

const noop = () => undefined;

/**
 * Fetches `path` from the API (pass `null` to skip). Stale-while-revalidate: data cached
 * for the path shows at once and is refreshed in the background. No retries.
 *
 * `load` replaces the request when the screen mounts, e.g. to fetch the whole task page at once
 * (decision 0034). `reload` always fetches `path` itself.
 */
export function useApiQuery<T>(
  path: string | null,
  options: { load?: Loader } = {},
): QueryState<T> {
  // Used when the path changes; a new loader alone is no reason to fetch again.
  const load = useRef(options.load);
  useEffect(() => {
    load.current = options.load;
  });
  const subscribe = useCallback(
    (onChange: () => void) => (path === null ? noop : subscribeCache(path, onChange)),
    [path],
  );
  const entry = useSyncExternalStore(
    subscribe,
    () => (path === null ? undefined : readCache(path)),
    () => undefined,
  );

  useEffect(() => {
    if (path !== null) revalidate(path, load.current);
  }, [path]);

  const reload = useCallback(() => {
    if (path !== null) void fetchIntoCache(path, true);
  }, [path]);

  return {
    data: entry?.data as T | undefined,
    error: entry?.error,
    loading: path !== null && !entry,
    reload,
  };
}
