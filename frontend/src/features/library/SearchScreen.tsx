import { useT } from "../../i18n";
import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

import { searchMedia } from "../../api/catalog";
import { SearchGrid, SearchResultAction } from "../../components/search/SearchLayout";
import { SearchResultCard } from "../../components/search/SearchResultCard";
import { SearchResultsSkeleton } from "../../components/search/SearchSkeleton";
import { ActionButton, Notice, PageHeading, PageScreen } from "../../components/ui";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { getCategoryLabel, getProviderName, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { getSearchResultSummary } from "./searchResultSummary";
import type { LibraryRecord } from "../../types/library";
import type { LibraryEntryRef, MediaCategory, SearchResult, SearchResponse } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import { Pagination } from "../../components/ui/Pagination";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { searchProblemsText } from "../../lib/searchProblems";


export function SearchScreen({
  query,
  page = 1,
  onPageChange,
  category,
  onOpenCatalog,
  onOpenEntry,
  preferences,
  onOpenDetail
}: {
  query: string;
  page?: number;
  onPageChange: (page: number) => void;
  category: MediaCategory | "";
  onOpenCatalog: (result: SearchResult) => void;
  /** Opens the user's record of a result, by the work's address the result gives. */
  onOpenEntry: (entry: LibraryEntryRef) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const [addingResult, setAddingResult] = useState<SearchResult | null>(null);
  useEffect(() => {
    setAddingResult(null);
  }, [query, category, page]);
  const searchQuery = useQuery({
    queryKey: queryKeys.search.numbered(query, category, preferences.search_sources, page),
    queryFn: ({ signal }): Promise<SearchResponse> => searchMedia(query, category, signal, page).then((data) => ({
      ...data, results: data.results.map((result) => result.classification?.basis === "unknown" && category
        ? { ...result, context_category: category } : result)
    })),
    enabled: !!query,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });

  const seen = new Set<string>();
  const results = (searchQuery.data?.results ?? []).filter((result) => {
    const key = workKey(result);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const problems = searchQuery.data?.problems ?? [];
  // After a change the results are read again, and until then which works are in the library may be out of date, so
  // their open and add actions wait rather than add a work twice.
  const revalidating = searchQuery.isFetching && searchQuery.isStale;
  const hasNextPage = searchQuery.data?.pagination.has_next ?? false;
  const hasMixedProviders = new Set(results.map((result) => result.source.provider)).size > 1;
  const scopeLabel = category ? getCategoryLabel(t, category) : t("app.search.all");

  return (
    <PageScreen>
      <PageHeading subtitle={t("library.search.subtitle", { scope: scopeLabel })} title={query} />
      {searchQuery.isLoading && <SearchResultsSkeleton />}
      {searchQuery.error && <Notice state="error">{searchQuery.error.message}<ActionButton onClick={() => void searchQuery.refetch()} disabled={searchQuery.isFetching}>{t("app.retry")}</ActionButton></Notice>}
      {!!problems.length && (
        <Notice state="warning">{searchProblemsText(t, problems)}
          <ActionButton size="compact" onClick={() => void searchQuery.refetch()} disabled={searchQuery.isFetching}>{t("app.retry")}</ActionButton>
        </Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !problems.length && !results.length && <Notice>{hasNextPage ? t("library.search.noPageMatches") : page > 1 ? t("library.search.emptyPage") : t("lists.items.noResults")}</Notice>}
      {!!results.length && (
        <SearchGrid>
          {results.map((result) => {
            const summary = getSearchResultSummary(t, result, category, hasMixedProviders);
            // The server says which results are in the library already.
            const existing = result.library_entry;
            const openResult = () => existing ? onOpenEntry(existing) : onOpenCatalog(result);
            return (
              <SearchResultCard
                action={(
                  <SearchResultAction variant="primary"
                    disabled={revalidating}
                    onClick={() => {
                      if (existing) {
                        onOpenEntry(existing);
                        return;
                      }
                      setAddingResult(result);
                    }}
                    size="compact"
                    type="button"
                  >
                    {!existing && <FontAwesomeIcon icon={faPlus} />}
                    {existing ? t("library.search.open") : t("detail.catalog.add")}
                  </SearchResultAction>
                )}
                key={workKey(result)}
                onOpen={openResult}
                result={result}
                summary={summary}
                summaryTitle={hasMixedProviders ? summary : [summary, getProviderName(t, result.source.provider)].filter(Boolean).join(" · ")}
              />
            );
          })}
        </SearchGrid>
      )}
      <Pagination page={page} totalPages={searchQuery.data?.pagination.total_pages}
        hasNext={hasNextPage} loading={searchQuery.isFetching} onChange={onPageChange} />
      <DialogPresence>{addingResult && (
        <AddTrackingDialog
          preferences={preferences}
          result={addingResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAddingResult(null)}
        />
      )}</DialogPresence>
    </PageScreen>
  );
}
