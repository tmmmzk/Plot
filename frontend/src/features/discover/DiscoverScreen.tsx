import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getDiscover } from "../../api";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { SearchResultCard } from "../../components/search/SearchResultCard";
import { ActionButton, Notice, PageHeading, SearchResultCardSkeleton, SegmentedControl } from "../../components/ui";
import { mediaTypes, getMediaTypeLabel, getSearchResultSummary } from "../../lib/media";
import type {
  DiscoverMediaType,
  DiscoverSection,
  LibrarySummary,
  SearchResult
} from "../../types";

const discoverCacheTtlMs = 30 * 60 * 1000;
const typeOptions = mediaTypes.map((type) => ({ label: type.label, value: type.value as DiscoverMediaType }));

export function DiscoverScreen({
  library,
  mediaType,
  onMediaTypeChange,
  onOpenCatalog,
  onOpenDetail
}: {
  library: LibrarySummary[];
  mediaType: DiscoverMediaType;
  onMediaTypeChange: (mediaType: DiscoverMediaType) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
}) {
  const discoverQuery = useQuery({
    queryKey: ["discover", mediaType],
    queryFn: ({ signal }) => getDiscover(mediaType, signal),
    staleTime: discoverCacheTtlMs,
    gcTime: discoverCacheTtlMs
  });

  const sections = useMemo(() => (
    (discoverQuery.data?.sections ?? []).map((section) => ({
      ...section,
      items: uniqueItems(section.items)
    })).filter((section) => section.items.length > 0)
  ), [discoverQuery.data?.sections]);
  const problems = discoverQuery.data?.problems ?? [];

  return (
    <section className="pageScreen discoverScreen">
      <PageHeading title="둘러보기" />
      <div className="discoverTypeScroller">
        <SegmentedControl
          ariaLabel="둘러볼 미디어 종류"
          className="discoverTypeControl"
          options={typeOptions}
          value={mediaType}
          onChange={onMediaTypeChange}
        />
      </div>

      {discoverQuery.isLoading && <DiscoverSkeleton />}
      {discoverQuery.error && (
        <Notice state="error">
          {discoverQuery.error.message}
          <ActionButton disabled={discoverQuery.isFetching} onClick={() => void discoverQuery.refetch()}>다시 시도</ActionButton>
        </Notice>
      )}
      {!!problems.length && (
        <Notice state="warning">
          {problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}
          <ActionButton disabled={discoverQuery.isFetching} size="compact" onClick={() => void discoverQuery.refetch()}>다시 시도</ActionButton>
        </Notice>
      )}
      {!discoverQuery.isLoading && !discoverQuery.error && !sections.length && (
        <Notice>{problems.length ? "표시할 둘러보기 항목이 없습니다." : `${getMediaTypeLabel(mediaType)} 둘러보기 항목이 아직 없습니다.`}</Notice>
      )}

      {!!sections.length && (
        <div className="discoverSections">
          {sections.map((section) => (
            <DiscoverRail
              key={`${mediaType}:${section.provider_key}:${section.key}`}
              library={library}
              mediaType={mediaType}
              section={section}
              onOpenCatalog={onOpenCatalog}
              onOpenDetail={onOpenDetail}
            />
          ))}
        </div>
      )}

    </section>
  );
}

function DiscoverRail({
  library,
  mediaType,
  onOpenCatalog,
  onOpenDetail,
  section
}: {
  library: LibrarySummary[];
  mediaType: DiscoverMediaType;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  section: DiscoverSection;
}) {
  return (
    <section className="posterShelf">
      <DragScrollRail
        className="posterRail"
        heading={<h2>{section.title}</h2>}
        itemCount={section.items.length}
        label={section.title}
      >
        {section.items.map((result, index) => {
          const existing = library.find((item) => (
            item.provider === result.provider_key
              && item.provider_id === result.provider_id
              && item.media_type === result.media_type
          ));
          const openResult = () => existing ? onOpenDetail(existing.id, existing) : onOpenCatalog(result);
          const summary = getSearchResultSummary(result, mediaType, false) || result.provider_name;
          return (
            <SearchResultCard
              key={`${result.provider_key}:${result.media_type}:${result.provider_id}`}
              layout="rail"
              onOpen={openResult}
              posterOverlay={<span className="discoverRank">{index + 1}</span>}
              result={result}
              summary={summary}
              titleLines={2}
            />
          );
        })}
      </DragScrollRail>
    </section>
  );
}

function uniqueItems(items: SearchResult[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.provider_key}:${item.media_type}:${item.provider_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function DiscoverSkeleton() {
  return (
    <div aria-busy="true" aria-label="둘러보기 작품을 불러오는 중입니다" className="discoverSections">
      {Array.from({ length: 3 }, (_, sectionIndex) => (
        <section className="posterShelf" key={sectionIndex}>
          <span aria-hidden="true" className="discoverSkeletonHeading skeletonBlock" />
          <div className="posterRail discoverSkeletonRail">
            {Array.from({ length: 7 }, (_, itemIndex) => (
              <SearchResultCardSkeleton key={itemIndex} layout="rail" showAction={false} titleLines={2} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
