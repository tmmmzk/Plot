import { useQuery } from "@tanstack/react-query";

import { getLibraryCounts } from "../api/library";
import { queryKeys } from "./queryKeys";

/**
 * Each category's cards and records, which the menu, the home and the category screens show. Seen again, a screen
 * reads them again, so a change made elsewhere shows.
 */
export function useLibraryCounts() {
  return useQuery({ queryKey: queryKeys.library.counts, queryFn: ({ signal }) => getLibraryCounts(signal), refetchOnWindowFocus: true });
}
