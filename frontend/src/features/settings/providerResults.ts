import type { QueryClient } from "@tanstack/react-query";

import { readAgain } from "../../lib/mutationQueue";
import { queryKeys } from "../../lib/queryKeys";

/**
 * Reads again what the providers answer: search, catalog works and structure, and discover. Turning a provider on or
 * off and changing the catalog language or country both change those answers, so both settings call this one list.
 * `readAgain` also restarts a first read that may have left before the change.
 */
export function readProviderResultsAgain(client: QueryClient) {
  return Promise.all([queryKeys.providers.search, queryKeys.providers.catalog, queryKeys.providers.catalogStructure, queryKeys.discover()]
    .map((queryKey) => readAgain(client, queryKey)));
}
