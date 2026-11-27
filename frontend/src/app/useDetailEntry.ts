import { type QueryClient, useQuery } from "@tanstack/react-query";

import { ApiError } from "../api/client";
import { getLibraryRecordAt, type LibraryAddress } from "../api/library";
import { queryKeys } from "../lib/queryKeys";
import type { LibraryRecord } from "../types/library";
import type { Screen } from "./routing";

/** What the screen names a library work by: a detail or season address, or an old link's record ID. */
export function screenAddress(screen: Screen): LibraryAddress | undefined {
  if (screen.kind === "season") {
    const { target } = screen;
    return target.kind === "library" ? { category: target.category, slug: target.slug, season: true } : undefined;
  }
  if (screen.kind !== "detail") return undefined;
  if (screen.category && screen.slug) return { category: screen.category, slug: screen.slug, season: false };
  return screen.entryId ? { entryId: screen.entryId } : undefined;
}

/**
 * Keep a record as the answer for its work's own addresses, so a screen opened on it, from a card or after a redirect
 * to the work's right address, draws at once. A card can be older than the server's answer, such as one another tab
 * moved to another category, so unless the answer is the server's own the screen asks again behind it.
 */
export function rememberRecordAddress(client: QueryClient, row: LibraryRecord, { answered = false } = {}) {
  const at = { category: row.item.classification.effective, slug: row.item.slug };
  const updatedAt = answered ? Date.now() : 0;
  client.setQueryData(queryKeys.library.address({ ...at, season: false }), row, { updatedAt });
  if (row.item.media_type === "tv") client.setQueryData(queryKeys.library.address({ ...at, season: true }), row, { updatedAt });
}

/** The library record the screen's address opens on; `missing` once the server says no work is there. */
export function useDetailEntry(client: QueryClient, screen: Screen) {
  const address = screenAddress(screen);
  const query = useQuery({
    queryKey: queryKeys.library.address(address ?? { entryId: 0 }),
    queryFn: async ({ signal }) => {
      const row = await getLibraryRecordAt(address!, signal);
      rememberRecordAddress(client, row, { answered: true });
      return row;
    },
    enabled: address !== undefined
  });
  // A failed answer outweighs a record kept from before, as the detail screen's own reads do: the server's word that no
  // work is there, such as a work since deleted, shows as missing, and any other failure offers to try again.
  const missing = query.error instanceof ApiError && query.error.status === 404;
  return {
    addressed: address !== undefined,
    entry: address && !query.isError ? query.data : undefined,
    missing,
    error: missing ? null : query.error,
    onRetry: () => void query.refetch()
  };
}
