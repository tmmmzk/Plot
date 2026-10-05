import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

import { searchMedia } from "../../api/catalog";
import { SearchResultCard } from "../../components/search/SearchResultCard";
import { ActionButton, Notice, PageHeading, SearchResultsSkeleton } from "../../components/ui";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { getSearchResultSummary } from "./searchResultSummary";
import type { LibrarySummary } from "../../types/library";
import type { MediaType, SearchResult, SearchResponse } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import { Pagination } from "../../components/ui/Pagination";
import { DialogPresence } from "../../components/dialog/DialogPresence";


export function SearchScreen({
  query,
  page = 1,
  onPageChange,
  mediaType,
  library,
  onOpenCatalog,
  preferences,
  onOpenDetail
}: {
  query: string;
  page?: number;
  onPageChange: (page: number) => void;
  mediaType: MediaType | "";
  library: LibrarySummary[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: UserPreferences;
}) {
  const [addingResult, setAddingResult] = useState<SearchResult | null>(null);
  useEffect(() => {
    setAddingResult(null);
  }, [query, mediaType, page]);
  const searchQuery = useQuery({
    queryKey: queryKeys.search.numbered(query, mediaType, preferences.search_sources, page),
    queryFn: ({ signal }): Promise<SearchResponse> => searchMedia(query, mediaType, signal, page).then((data) => ({
      ...data, results: data.results.map((result) => result.classification?.basis === "unknown" && mediaType
        ? { ...result, context_category: mediaType } : result)
    })),
    enabled: !!query,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });

  const seen = new Set<string>();
  const results = (searchQuery.data?.results ?? []).filter((result) => {
    const key = `${result.provider_key}:${result.media_type}:${result.provider_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const problems = searchQuery.data?.problems ?? [];
  const hasNextPage = searchQuery.data?.pagination.has_next ?? false;
  const hasMixedProviders = new Set(results.map((result) => result.provider_key)).size > 1;
  const scopeLabel = mediaType ? getMediaTypeLabel(mediaType) : "전체";

  return (
    <section className="pageScreen searchResultsScreen">
      <PageHeading subtitle={`${scopeLabel} 검색`} title={query} />
      {searchQuery.isLoading && <SearchResultsSkeleton count={8} />}
      {searchQuery.error && <Notice state="error">{searchQuery.error.message}<ActionButton onClick={() => void searchQuery.refetch()} disabled={searchQuery.isFetching}>다시 시도</ActionButton></Notice>}
      {!!problems.length && (
        <Notice state="warning">{problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}
          <ActionButton size="compact" onClick={() => void searchQuery.refetch()} disabled={searchQuery.isFetching}>다시 시도</ActionButton>
        </Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !problems.length && !results.length && <Notice>{hasNextPage ? "이 페이지에는 일치하는 결과가 없습니다. 다음 페이지를 확인해 주세요." : page > 1 ? "이 페이지에는 결과가 없습니다. 이전 페이지로 돌아갈 수 있습니다." : "검색 결과가 없습니다"}</Notice>}
      {!!results.length && (
        <div className="searchGrid">
          {results.map((result) => {
            const summary = getSearchResultSummary(result, mediaType, hasMixedProviders);
            const existing = library.find(
              (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
            );
            const openResult = () => existing ? onOpenDetail(existing.id, existing) : onOpenCatalog(result);
            return (
              <SearchResultCard
                action={(
                  <ActionButton variant="primary"
                    className="searchAction"
                    onClick={() => {
                      if (existing) {
                        onOpenDetail(existing.id, existing);
                        return;
                      }
                      setAddingResult(result);
                    }}
                    size="compact"
                    type="button"
                  >
                    {!existing && <FontAwesomeIcon icon={faPlus} />}
                    {existing ? "열기" : "추가"}
                  </ActionButton>
                )}
                key={`${result.provider_key}:${result.provider_id}:${result.media_type}`}
                onOpen={openResult}
                result={result}
                summary={summary}
                summaryTitle={hasMixedProviders ? summary : [summary, result.provider_name].filter(Boolean).join(" · ")}
              />
            );
          })}
        </div>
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
    </section>
  );
}
