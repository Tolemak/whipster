import { useEffect, useState } from "react";

const GUARD_MS = 600;

/** Keeps a new button that gives a consent off for a moment, so that a click meant for something else does not count. */
export function useGuard(): readonly [boolean, (ready: boolean) => void] {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), GUARD_MS);
    return () => clearTimeout(timer);
  }, []);
  return [ready, setReady];
}
