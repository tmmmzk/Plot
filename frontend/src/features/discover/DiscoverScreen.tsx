import { useT, type Translate } from "../../i18n";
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
import { SkeletonRegion } from "../../components/ui/Skeleton";
import { getCategoryLabel, getProviderName, mediaCategories, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { getSearchResultSummary } from "../library/searchResultSummary";
import type { DiscoverSection, MediaCategory, SearchResult } from "../../types/media";
import discoverStyles from "./discover.module.css";
import { searchProblemsText } from "../../lib/searchProblems";

const discoverCacheTtlMs = 30 * 60 * 1000;
const typeOptions = (t: Translate) => (mediaCategories(t).map((type) => ({ label: type.label, value: type.value })));
/** Rail headings by the server's section keys (`DISCOVER_SECTIONS` in `providers/discover.py`); a test keeps the two the same. */
export const discoverSectionTitles = (t: Translate): Record<MediaCategory, Record<string, string>> => ({
  movie: { trending: t("discover.sections.movie.trending"), now_playing: t("discover.sections.movie.nowPlaying"), upcoming: t("discover.sections.movie.upcoming") },
  tv: { trending: t("discover.sections.tv.trending"), on_the_air: t("discover.sections.tv.onTheAir"), popular: t("discover.sections.tv.popular") },
  anime: { trending: t("discover.sections.anime.trending"), airing: t("discover.sections.anime.airing"), upcoming: t("discover.sections.anime.upcoming") },
  manga: { trending: t("discover.sections.manga.trending"), popular: t("discover.sections.manga.popular"), new: t("discover.sections.manga.new") },
  game: { popular: t("discover.sections.game.popular"), upcoming: t("discover.sections.game.upcoming"), recent: t("discover.sections.game.recent") },
  book: { realtime: t("discover.sections.book.realtime"), bestseller: t("discover.sections.book.bestseller"), new: t("discover.sections.book.new") }
});

export function DiscoverScreen({
  category,
  onCategoryChange,
  onOpenCatalog
}: {
  category: MediaCategory;
  onCategoryChange: (category: MediaCategory) => void;
  onOpenCatalog: (result: SearchResult) => void;
}) {
  const t = useT();
  const discoverQuery = useQuery({
    queryKey: queryKeys.discover(category),
    queryFn: ({ signal }) => getDiscover(category, signal),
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
      <PageHeading title={t("app.nav.discover")} />
      <div className={discoverStyles.typeScroller}>
        <SegmentedControl
          ariaLabel={t("discover.screen.mediaType")}
          className={discoverStyles.typeControl}
          options={typeOptions(t)}
          value={category}
          onChange={onCategoryChange}
        />
      </div>
      <Select
        aria-label={t("discover.screen.mediaType")}
        className={discoverStyles.typeSelect}
        value={category}
        onChange={(event) => onCategoryChange(event.target.value as MediaCategory)}
      >
        {typeOptions(t).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>

      {discoverQuery.isLoading && <DiscoverSkeleton category={category} />}
      {discoverQuery.error && (
        <Notice state="error">
          {discoverQuery.error.message}
          <ActionButton disabled={discoverQuery.isFetching} onClick={() => void discoverQuery.refetch()}>{t("app.retry")}</ActionButton>
        </Notice>
      )}
      {!!problems.length && (
        <Notice state="warning">
          {searchProblemsText(t, problems)}
          <ActionButton disabled={discoverQuery.isFetching} size="compact" onClick={() => void discoverQuery.refetch()}>{t("app.retry")}</ActionButton>
        </Notice>
      )}
      {!discoverQuery.isLoading && !discoverQuery.error && !sections.length && (
        <Notice>{problems.length ? t("discover.screen.empty") : t("discover.screen.emptyCategory", { category: getCategoryLabel(t, category) })}</Notice>
      )}

      {!!sections.length && (
        <div className={discoverStyles.sections}>
          {sections.map((section) => (
            <DiscoverRail
              key={`${category}:${section.key}`}
              category={category}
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
  category,
  onOpenCatalog,
  section
}: {
  category: MediaCategory;
  onOpenCatalog: (result: SearchResult) => void;
  section: DiscoverSection;
}) {
  const t = useT();
  const title = discoverSectionTitles(t)[category][section.key];
  return (
    <PosterShelfFrame>
      <DragScrollRail
        heading={<h2>{title}</h2>}
        itemCount={section.items.length}
        label={title}
        reserveControlSpace
        variant="poster"
      >
        {section.items.map((result, index) => {
          const summary = getSearchResultSummary(t, result, category, false) || getProviderName(t, result.source.provider);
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

function DiscoverSkeleton({ category }: { category: MediaCategory }) {
  const t = useT();
  // A rail is as tall as its longest title, and film and TV titles rarely take a second line.
  const titleLines = category === "movie" || category === "tv" ? 1 : 2;
  return (
    <SkeletonRegion announce={t("discover.screen.loading")} className={discoverStyles.sections}>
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
