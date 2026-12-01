import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../lib/queryKeys";

/**
 * Reads again what the providers answer: search, catalog works and structure, and discover. Turning a provider on or
 * off and changing the catalog language or country both change those answers, so both settings call this one list.
 */
export function readProviderResultsAgain(client: QueryClient) {
  return Promise.all([queryKeys.providers.search, queryKeys.providers.catalog, queryKeys.providers.catalogStructure, queryKeys.discover()]
    .map((queryKey) => client.invalidateQueries({ queryKey })));
}
