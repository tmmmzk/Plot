import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getDiscover } from "../../api/catalog";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { SearchResultCard } from "../../components/search/SearchResultCard";
import { ActionButton, Notice, PageHeading, SearchResultCardSkeleton, SegmentedControl } from "../../components/ui";
import { mediaTypes, getMediaTypeLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { getSearchResultSummary } from "../library/searchResultSummary";
import type { DiscoverMediaType, DiscoverSection, SearchResult } from "../../types/media";

const discoverCacheTtlMs = 30 * 60 * 1000;
const typeOptions = mediaTypes.map((type) => ({ label: type.label, value: type.value }));

export function DiscoverScreen({
  mediaType,
  onMediaTypeChange,
  onOpenCatalog
}: {
  mediaType: DiscoverMediaType;
  onMediaTypeChange: (mediaType: DiscoverMediaType) => void;
  onOpenCatalog: (result: SearchResult) => void;
}) {
  const discoverQuery = useQuery({
    queryKey: queryKeys.discover(mediaType),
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
      <select
        aria-label="둘러볼 미디어 종류"
        className="discoverTypeSelect formControl"
        value={mediaType}
        onChange={(event) => onMediaTypeChange(event.target.value as DiscoverMediaType)}
      >
        {typeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>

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
              key={`${mediaType}:${section.key}`}
              mediaType={mediaType}
              section={section}
              onOpenCatalog={onOpenCatalog}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function DiscoverRail({
  mediaType,
  onOpenCatalog,
  section
}: {
  mediaType: DiscoverMediaType;
  onOpenCatalog: (result: SearchResult) => void;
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
          const summary = getSearchResultSummary(result, mediaType, false) || result.provider_name;
          return (
            <SearchResultCard
              key={`${result.provider_key}:${result.media_type}:${result.provider_id}`}
              layout="rail"
              onOpen={() => onOpenCatalog(result)}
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
          <div className="dragRailGroup">
            <div className="dragRailHeader">
              <div className="dragRailHeading">
                <span aria-hidden="true" className="discoverSkeletonHeading skeletonBlock" />
              </div>
            </div>
            <div className="dragRailFrame">
              <div className="dragRail posterRail discoverSkeletonRail">
                {Array.from({ length: 7 }, (_, itemIndex) => (
                  <SearchResultCardSkeleton key={itemIndex} layout="rail" showAction={false} titleLines={2} />
                ))}
              </div>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}
