import { useCallback, useEffect, useState } from "react";

import type { FeedItem, FeedPage } from "@/api/browse";

interface State {
  key: string;
  items: FeedItem[];
  next: string | null;
  suggestions?: FeedPage["suggestions"];
  error?: unknown;
  loadingMore: boolean;
  moreError?: unknown;
}

/**
 * A list that loads page by page with the server's cursor. Changing `key` (a new filter or search) starts again;
 * the old items stay on screen until the first new page arrives. `load` must be stable for a given key.
 */
export function useFeedList(load: (cursor: string | null) => Promise<FeedPage>, key: string) {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<State>({ key: "", items: [], next: null, loadingMore: false });
  const runKey = `${key}#${tick}`;

  useEffect(() => {
    let live = true;
    load(null)
      .then((p) => { if (live) setState({ key: runKey, items: p.items, next: p.nextCursor, suggestions: p.suggestions, loadingMore: false }); })
      .catch((error) => { if (live) setState((s) => ({ ...s, key: runKey, error, loadingMore: false })); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` changes with `key` by contract
  }, [runKey]);

  const loadMore = useCallback(() => {
    if (!state.next || state.loadingMore || state.key !== runKey) return;
    const cursor = state.next;
    setState((s) => ({ ...s, loadingMore: true, moreError: undefined }));
    load(cursor)
      .then((p) => setState((s) => ({ ...s, items: [...s.items, ...p.items], next: p.nextCursor, loadingMore: false })))
      .catch((moreError) => setState((s) => ({ ...s, loadingMore: false, moreError })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.next, state.loadingMore, state.key, runKey]);

  const settled = state.key === runKey;
  return {
    items: state.items,
    suggestions: settled ? state.suggestions : undefined,
    error: settled ? state.error : undefined,
    /** nothing to show yet */
    loading: !settled && state.items.length === 0 && !state.error,
    /** old items are showing while a new page-one loads */
    refreshing: !settled && (state.items.length > 0 || !!state.error),
    loadingMore: state.loadingMore,
    moreError: state.moreError,
    hasMore: !!state.next,
    loadMore,
    reload: useCallback(() => setTick((n) => n + 1), []),
  };
}
