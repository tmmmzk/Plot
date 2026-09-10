import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

import { searchMedia } from "../../api";
import { ActionButton, Notice, PageHeading, SearchResultsSkeleton } from "../../components/ui";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import {
  getMediaTypeLabel, mediaFormatLabels
} from "../../lib/media";
import type { LibrarySummary, MediaType, SearchResult, SearchResponse, UserPreferences } from "../../types";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";


export function SearchScreen({
  query,
  mediaType,
  library,
  onOpenCatalog,
  preferences,
  onOpenDetail
}: {
  query: string;
  mediaType: MediaType | "";
  library: LibrarySummary[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: UserPreferences;
}) {
  const [addingResult, setAddingResult] = useState<SearchResult | null>(null);
  const searchQuery = useInfiniteQuery({
    queryKey: ["search", "pages", query, mediaType, preferences.search_sources],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: SearchResponse) => lastPage.next_cursor || undefined,
    queryFn: ({ signal, pageParam }): Promise<SearchResponse> => searchMedia(query, mediaType, signal, pageParam).then((data) => ({
      ...data, results: data.results.map((result) => result.classification_basis === "unknown" && mediaType
        ? { ...result, library_category: mediaType } : result)
    })),
    enabled: !!query,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });

  const seen = new Set<string>();
  const results = (searchQuery.data?.pages.flatMap((page) => page.results) ?? []).filter((result) => {
    const key = `${result.provider_key}:${result.media_type}:${result.provider_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const pages = searchQuery.data?.pages ?? [];
  const problems = pages[pages.length - 1]?.problems ?? [];
  const scopeLabel = mediaType ? getMediaTypeLabel(mediaType) : "전체";

  return (
    <section className="pageScreen searchResultsScreen">
      <PageHeading subtitle={searchQuery.isLoading ? `${scopeLabel} 검색 중` : `${scopeLabel} 검색 · ${results.length}개 표시 중`} title={query} />
      {searchQuery.isLoading && <SearchResultsSkeleton count={8} />}
      {searchQuery.error && <Notice state="error">{searchQuery.error.message}</Notice>}
      {!!problems.length && (
        <Notice state="warning">{problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !results.length && <Notice>{searchQuery.hasNextPage ? "현재까지 일치하는 결과가 없습니다. 더 보기를 눌러 계속 검색할 수 있습니다." : "검색 결과가 없습니다"}</Notice>}
      {!!results.length && (
        <div className="searchGrid">
          {results.map((result) => {
            const editionSummary = [...new Set([
              result.metadata.publication_format === "전자책" ? "전자책" : "",
              result.metadata.edition_statement, result.metadata.volume_label, result.metadata.edition_title,
              result.provider_key === "igdb" && result.metadata.media_format !== "Main Game"
                ? mediaFormatLabels[result.metadata.media_format] || result.metadata.media_format : ""
            ].filter((value): value is string => !!value?.trim() && !result.title.includes(value)))].join(" · ");
            const existing = library.find(
              (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
            );
            const openResult = () => existing ? onOpenDetail(existing.id, existing) : onOpenCatalog(result);
            return (
              <article className="searchCard" key={`${result.provider_key}:${result.provider_id}:${result.media_type}`}>
                <button
                  className="searchPoster"
                  aria-label={`${result.title} 상세 보기`}
                  onClick={openResult}
                  type="button"
                >
                  {result.poster_url ? <img alt="" loading="lazy" src={result.poster_url} /> : <span>{getMediaTypeLabel(result.media_type)}</span>}
                </button>
                <button className="searchResultTitle" onClick={openResult} title={result.title} type="button">{result.title}</button>
                <span title={[result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}>
                  {[getMediaTypeLabel(result.library_category || result.media_type), result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}
                </span>
                {editionSummary && <span>{editionSummary}</span>}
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
              </article>
            );
          })}
        </div>
      )}
      {searchQuery.hasNextPage && (
        <ActionButton onClick={() => void searchQuery.fetchNextPage()} disabled={searchQuery.isFetching}>
          {searchQuery.isFetchingNextPage ? "불러오는 중…" : "더 보기"}
        </ActionButton>
      )}
      {addingResult && (
        <AddTrackingDialog
          preferences={preferences}
          result={addingResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAddingResult(null)}
        />
      )}
    </section>
  );
}
