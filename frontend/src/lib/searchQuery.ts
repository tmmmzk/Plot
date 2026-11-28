import { useEffect, useState } from "react";

const SEARCH_DELAY_MS = 300;

/** What a search box searches for: its text without the spaces around it, once typing pauses, so a search does not
 * start on every key. A Korean input method keeps the last syllable composing until another key, so the text is
 * searched as it shows, composing syllable and all, rather than waiting for the composition to end. */
export function useSearchQuery(input: string) {
  const [query, setQuery] = useState(() => input.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input]);
  return query;
}
