import { useEffect, useState } from "react";

const SEARCH_DELAY_MS = 300;

/** What a search box searches for: its text without the spaces around it, once typing pauses, so a search does not
 * start on every key. While `paused` (a syllable being composed) the wait does not start, so half a syllable is not
 * searched for. */
export function useSearchQuery(input: string, paused = false) {
  const [query, setQuery] = useState(() => input.trim());
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input, paused]);
  return query;
}
