import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

import { searchMedia } from "../../api";
import { ActionButton, Notice, PageHeading, SearchResultsSkeleton } from "../../components/ui";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import {
  getMediaTypeLabel, mediaFormatLabels
} from "../../lib/media";
import type { LibrarySummary, MediaType, SearchResult, SearchResponse, UserPreferences } from "../../types";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import { readSearchPages, saveSearchPages } from "./searchPageHistory";


export function SearchScreen({
  query,
  page = 1,
  cursor,
  onPageChange,
  mediaType,
  library,
  onOpenCatalog,
  preferences,
  onOpenDetail
}: {
  query: string;
  page?: number;
  cursor?: string;
  onPageChange: (page: number, cursor?: string) => void;
  mediaType: MediaType | "";
  library: LibrarySummary[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: UserPreferences;
}) {
  const [addingResult, setAddingResult] = useState<SearchResult | null>(null);
  const scope = JSON.stringify([query, mediaType, preferences.search_sources]);
  const [visitedPages, setVisitedPages] = useState(() => readSearchPages(scope));
  useEffect(() => {
    setAddingResult(null);
    setVisitedPages((previous) => {
      const next = { ...previous, [page]: cursor || "" };
      saveSearchPages(scope, next);
      return next;
    });
  }, [scope, page, cursor]);
  const searchQuery = useQuery({
    queryKey: ["search", "page", query, mediaType, preferences.search_sources, cursor],
    queryFn: ({ signal }): Promise<SearchResponse> => searchMedia(query, mediaType, signal, cursor).then((data) => ({
      ...data, results: data.results.map((result) => result.classification_basis === "unknown" && mediaType
        ? { ...result, library_category: mediaType } : result)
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
  const hasNextPage = !!searchQuery.data?.next_cursor;
  const previousCursor = visitedPages[page - 1];
  const canGoBack = page > 1 && (page === 2 || !!previousCursor);
  const goNext = () => {
    if (searchQuery.isFetching || !searchQuery.data?.next_cursor) return;
    const next = { ...visitedPages, [page]: cursor || "", [page + 1]: searchQuery.data.next_cursor };
    setVisitedPages(next);
    saveSearchPages(scope, next);
    onPageChange(page + 1, searchQuery.data.next_cursor);
  };
  const pagination = searchQuery.data?.pagination ?? [];
  const singlePage = pagination.length === 1 ? pagination[0] : undefined;
  const totalPages = singlePage?.page === page && singlePage.total_pages ? singlePage.total_pages : null;

  return (
    <section className="pageScreen searchResultsScreen">
      <PageHeading title={query} />
      {searchQuery.isLoading && <SearchResultsSkeleton count={8} />}
      {searchQuery.error && <Notice state="error">{searchQuery.error.message}<ActionButton onClick={() => void searchQuery.refetch()} disabled={searchQuery.isFetching}>다시 시도</ActionButton></Notice>}
      {!!problems.length && (
        <Notice state="warning">{problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !results.length && <Notice>{hasNextPage ? "이 페이지에는 일치하는 결과가 없습니다. 다음 페이지를 확인해 주세요." : page > 1 ? "마지막 페이지입니다. 이전 페이지로 돌아갈 수 있습니다." : "검색 결과가 없습니다"}</Notice>}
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
      <nav className="searchPagination" aria-label="검색 페이지">
        {page > 2 && <ActionButton size="compact" onClick={() => onPageChange(1)}>처음</ActionButton>}
        <ActionButton size="compact" onClick={() => onPageChange(page - 1, page === 2 ? undefined : previousCursor)} disabled={!canGoBack}>이전</ActionButton>
        <span className="searchPageNumber" aria-current="page" aria-live="polite" aria-label={`${page}페이지${totalPages ? `, 총 ${totalPages}페이지` : ""}`}>{page}{totalPages ? ` / ${totalPages}` : ""}</span>
        <ActionButton size="compact" onClick={goNext} disabled={!hasNextPage || searchQuery.isFetching}>다음</ActionButton>
      </nav>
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
