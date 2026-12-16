import { useEffect, useState } from "react";
import type { AppState } from "../core/types.ts";

export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null);
  useEffect(() => {
    let fresh = true;
    const stop = window.whipster.onState((next) => {
      fresh = false;
      setState(next);
    });
    void window.whipster.getState().then((first) => {
      if (fresh) {
        setState(first);
      }
    });
    return () => {
      fresh = false;
      stop();
    };
  }, []);
  return state;
}
