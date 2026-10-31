import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getDiscover } from "../../api/catalog";
import { PosterShelfFrame } from "../../components/poster/PosterLayout";
import { PosterHeadingSkeleton } from "../../components/poster/PosterSkeleton";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { DragScrollRailSkeleton } from "../../components/scroll/DragScrollRailSkeleton";
import { SearchResultCard } from "../../components/search/SearchResultCard";
import { SearchResultCardSkeleton } from "../../components/search/SearchSkeleton";
import { ActionButton, Notice, PageHeading, PageScreen, SegmentedControl, Select } from "../../components/ui";
import { LoadingAnnouncement, SkeletonRegion } from "../../components/ui/Skeleton";
import { getMediaTypeLabel, getProviderName, mediaTypes, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { getSearchResultSummary } from "../library/searchResultSummary";
import type { DiscoverSection, MediaType, SearchResult } from "../../types/media";
import discoverStyles from "./discover.module.css";

const discoverCacheTtlMs = 30 * 60 * 1000;
const typeOptions = mediaTypes.map((type) => ({ label: type.label, value: type.value }));

export function DiscoverScreen({
  mediaType,
  onMediaTypeChange,
  onOpenCatalog
}: {
  mediaType: MediaType;
  onMediaTypeChange: (mediaType: MediaType) => void;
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
    <PageScreen>
      <PageHeading title="둘러보기" />
      <div className={discoverStyles.typeScroller}>
        <SegmentedControl
          ariaLabel="둘러볼 미디어 종류"
          className={discoverStyles.typeControl}
          options={typeOptions}
          value={mediaType}
          onChange={onMediaTypeChange}
        />
      </div>
      <Select
        aria-label="둘러볼 미디어 종류"
        className={discoverStyles.typeSelect}
        value={mediaType}
        onChange={(event) => onMediaTypeChange(event.target.value as MediaType)}
      >
        {typeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>

      {discoverQuery.isLoading && <DiscoverSkeleton mediaType={mediaType} />}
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
        <div className={discoverStyles.sections}>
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
    </PageScreen>
  );
}

function DiscoverRail({
  mediaType,
  onOpenCatalog,
  section
}: {
  mediaType: MediaType;
  onOpenCatalog: (result: SearchResult) => void;
  section: DiscoverSection;
}) {
  return (
    <PosterShelfFrame>
      <DragScrollRail
        heading={<h2>{section.title}</h2>}
        itemCount={section.items.length}
        label={section.title}
        reserveControlSpace
        variant="poster"
      >
        {section.items.map((result, index) => {
          const summary = getSearchResultSummary(result, mediaType, false) || getProviderName(result.source.provider);
          return (
            <SearchResultCard
              key={workKey(result)}
              layout="rail"
              onOpen={() => onOpenCatalog(result)}
              posterOverlay={<span className={discoverStyles.rank}>{index + 1}</span>}
              result={result}
              summary={summary}
              titleLines={2}
            />
          );
        })}
      </DragScrollRail>
    </PosterShelfFrame>
  );
}

function uniqueItems(items: SearchResult[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = workKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function DiscoverSkeleton({ mediaType }: { mediaType: MediaType }) {
  // A rail is as tall as its longest title, and film and TV titles rarely take a second line.
  const titleLines = mediaType === "movie" || mediaType === "tv" ? 1 : 2;
  return (
    <SkeletonRegion className={discoverStyles.sections}>
      <LoadingAnnouncement>둘러보기 작품을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: 3 }, (_, sectionIndex) => (
        <PosterShelfFrame key={sectionIndex}>
          <DragScrollRailSkeleton
            heading={<PosterHeadingSkeleton />}
            locked
            reserveControlSpace
            variant="poster"
          >
            {Array.from({ length: 7 }, (_, itemIndex) => (
              <SearchResultCardSkeleton key={itemIndex} layout="rail" showAction={false} titleLines={titleLines} />
            ))}
          </DragScrollRailSkeleton>
        </PosterShelfFrame>
      ))}
    </SkeletonRegion>
  );
}
