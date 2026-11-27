import { type QueryClient, useQuery } from "@tanstack/react-query";

import { ApiError } from "../api/client";
import { getLibraryRecordAt, lookupLibraryRecord, type LibraryAddress } from "../api/library";
import { queryKeys } from "../lib/queryKeys";
import { changedSince } from "../lib/trackingCache";
import type { LibraryRecord } from "../types/library";
import type { SearchResult } from "../types/media";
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

/** The provider's work a catalog or catalog season screen shows. */
export function screenCatalogResult(screen: Screen): SearchResult | undefined {
  if (screen.kind === "catalog") return screen.result;
  return screen.kind === "season" && screen.target.kind === "catalog" ? screen.target.result : undefined;
}

/**
 * The user's record of the provider's work on screen, asked once on arrival, however the screen was reached: a click
 * or an address typed in. A work in the library opens its library page instead, which the answer then draws at once.
 */
export function useCatalogEntry(client: QueryClient, screen: Screen) {
  const result = screenCatalogResult(screen);
  const queryKey = queryKeys.library.lookup(result?.source.provider ?? "", result?.source.id ?? "", result?.media_type ?? "");
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const row = await lookupLibraryRecord(result!, signal);
      if (row) rememberRecordAddress(client, row, { answered: true });
      return row;
    },
    enabled: result !== undefined
  });
  // An answer a change made out of date, such as "not in the library" for a work just added, is not used until it is
  // read again, rather than offer to add the work twice or open a deleted one. An answer only read again in passing,
  // such as on reconnecting, stays, so the page and a form open on it are kept.
  const answered = query.isSuccess && !changedSince(client, query.isStale, queryKey);
  return {
    looking: result !== undefined && !answered,
    entry: result && answered ? query.data ?? undefined : undefined,
    error: query.error,
    onRetry: () => void query.refetch()
  };
}
