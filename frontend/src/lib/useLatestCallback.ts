import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * One function for the component's whole life that calls the latest one given, so a memoized child handed it draws
 * again only when its own props change. It is for events, not for calling while drawing.
 */
export function useLatestCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
