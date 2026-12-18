import { useCallback, useEffect, useState } from "react";

import { api } from "@/api/client";

interface State<T> {
  key: string;
  data?: T;
  error?: unknown;
}

/**
 * Load a GET route when the screen opens. Keeps the previous data visible while refreshing (slow networks are normal,
 * design.md section 7). Pass null to wait (for example until a filter is chosen).
 */
export function useApi<T>(path: string | null) {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<State<T>>({ key: "" });
  const key = path ? `${path}#${tick}` : "";

  useEffect(() => {
    if (!path) return;
    const ctl = new AbortController();
    api<T>(path, { signal: ctl.signal })
      .then((data) => { if (!ctl.signal.aborted) setState({ key, data }); })
      .catch((error) => { if (!ctl.signal.aborted) setState((s) => ({ key, data: s.data, error })); });
    return () => ctl.abort();
  }, [path, key]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const settled = state.key === key;
  return {
    data: state.data,
    error: settled ? state.error : undefined,
    /** true until the first answer (no data yet) */
    loading: !!path && !state.data && !(settled && state.error),
    /** true while loading again with old data still showing */
    refreshing: !!path && !settled && !!state.data,
    reload,
  };
}
