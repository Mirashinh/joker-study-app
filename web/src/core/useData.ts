import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

export interface Data<T> {
  data: T | undefined;
  error: string | null;
  reload: () => Promise<void>;
}

/** Read an API address; keep showing the old value while reloading. */
export function useData<T>(path: string | null): Data<T> {
  const [state, setState] = useState<{ path: string | null; data?: T; error: string | null }>({ path, error: null });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (path === null) return;
    const turn = ++latest.current;
    try {
      const data = await api.get<T>(path);
      if (turn === latest.current) setState({ path, data, error: null });
    } catch (e) {
      if (turn === latest.current) setState((s) => ({ ...s, path, error: (e as Error).message }));
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => void latest.current++;
  }, [reload]);
  return { data: state.path === path ? state.data : undefined, error: state.error, reload };
}
