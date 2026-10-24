import { faArrowUpRightFromSquare, faStar } from "@fortawesome/free-solid-svg-icons";
import { useQueries } from "@tanstack/react-query";
import { Fragment, lazy, Suspense, useEffect, useRef } from "react";

import { getRating } from "../../api/catalog";
import { ApiError } from "../../api/client";
import { LoadingSpinner, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { normalizeCommunityScore } from "../../lib/format";
import { getProviderName, getSeasonLabel, mediaFormatLabels } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaItem } from "../../types/library";
import type { RatingSite } from "../../types/media";
import heroStyles from "./detail-hero.module.css";
import { HeroPopover, type HeroPopoverPanel, useHeroPopover } from "./HeroPopover";

// Both catalog and library works name their rating sources the same way.
export type ProviderScoreWork = Pick<MediaItem, "media_type"> & {
  source: Pick<MediaItem["source"], "provider" | "id" | "rating_sources">;
};

// The chart library loads only when a popover first shows the spread.
const HoverBars = lazy(() => import("../../components/charts/HoverBars"));
const DISTRIBUTION_HEIGHT = 110;

const compactCount = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 });

/** The provider's score card in the hero; for a work with rating sources, it opens what they tell of it. */
export function ProviderScoreCard({ item, score }: { item: ProviderScoreWork; score: number | null }) {
  const source = getProviderName(item.source.provider);
  const popover = useHeroPopover();
  const value = <>
    <em>{source} 평점</em>
    <span className={heroStyles.scoreValue}><FontAwesomeIcon icon={faStar} /><strong>{score === null ? "-" : score.toFixed(1)}</strong><small>/ 10</small></span>
  </>;

  if (!item.source.rating_sources.length) return <span className={heroStyles.scoreCard}>{value}</span>;
  return (
    <div className={heroStyles.scoreAnchor} {...popover.root}>
      <button className={heroStyles.scoreCard} {...popover.button}>{value}</button>
      {popover.mounted && (
        <RatingPopover item={item} panel={popover.panel} source={source} />
      )}
    </div>
  );
}

function RatingPopover({ item, panel, source }: { item: ProviderScoreWork; panel: HeroPopoverPanel; source: string }) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Asked only once the card opens, so a detail screen alone costs the sources nothing; each source answers on its own.
  const queries = useQueries({
    queries: item.source.rating_sources.map((ratingSource) => ({
      queryKey: queryKeys.providers.catalogRating(ratingSource, item.source.provider, item.source.id, item.media_type),
      queryFn: ({ signal }) => getRating(ratingSource, item, signal),
      staleTime: 60 * 60 * 1000
    }))
  });

  // The panel takes focus, so Esc reaches it and it is read out.
  useEffect(() => {
    if (panel.open) panelRef.current?.focus();
  }, [panel.open]);

  return (
    <HeroPopover busy={queries.some((query) => query.isPending)} className={heroStyles.ratingPopover} label={`${source} 평점 상세`} panel={panel} panelRef={panelRef} tabIndex={-1}>
      {queries.map((query, index) => <Fragment key={item.source.rating_sources[index]}>
        {query.isPending && <div className={heroStyles.ratingLoading}><LoadingSpinner label="평점을 불러오는 중입니다" /></div>}
        {query.error && !notFound(query.error) && <Notice state="error">{query.error.message}</Notice>}
        {query.data?.sites.map((site) => <RatingDetails key={site.site} site={site} />)}
      </Fragment>)}
      {queries.every((query) => query.error && notFound(query.error)) && <span className={heroStyles.ratingNote}>평점 사이트에 이 작품의 평점이 없어요</span>}
    </HeroPopover>
  );
}

// A source that does not know the work just has nothing to show.
function notFound(error: Error) {
  return error instanceof ApiError && error.status === 404;
}

function RatingDetails({ site }: { site: RatingSite }) {
  const name = getProviderName(site.site);
  const averageScore = site.scores.find((item) => item.kind === "average");
  const meanScore = site.scores.find((item) => item.kind === "mean");
  const average = averageScore ? normalizeCommunityScore(averageScore.value, averageScore.scale) : null;
  const mean = meanScore ? normalizeCommunityScore(meanScore.value, meanScore.scale) : null;
  const spread = site.distribution.reduce((sum, item) => sum + item.count, 0);
  // A site without a spread says how many scored beside its average.
  const total = spread || (averageScore?.count ?? 0);
  const counts = Object.fromEntries(site.counts.map((item) => [item.kind, item.count]));
  const rankings = [...site.rankings].sort((left, right) => Number(left.kind === "popular") - Number(right.kind === "popular"));
  return <>
    <div className={heroStyles.ratingSummary}>
      <strong>{average != null ? average.toFixed(1) : "-"}<small> / 10</small></strong>
      {total > 0 && <span>{total.toLocaleString("ko-KR")}명</span>}
    </div>
    {!total && <span className={heroStyles.ratingNote}>아직 점수를 매긴 사람이 없어요</span>}
    {/* The plain mean shows only when the weighting moved it, or when it is all there is. */}
    {mean != null && mean.toFixed(1) !== average?.toFixed(1) && <span className={heroStyles.ratingNote}>단순 평균 {mean.toFixed(1)}</span>}
    {spread > 0 && <div>
      <Suspense fallback={<div style={{ height: DISTRIBUTION_HEIGHT }} />}>
        <HoverBars
          data={site.distribution.map(({ count, score }) => ({ label: String(score / 10), value: count, highlight: true }))}
          format={(count) => `${count.toLocaleString("ko-KR")}명 · ${Math.round(count / spread * 100)}%`}
          formatLabel={(label) => `${label}점`}
          height={DISTRIBUTION_HEIGHT}
        />
      </Suspense>
      {/* The chart answers the pointer; the same counts are read out from this list. */}
      <ol aria-label="점수 분포" className="srOnly">
        {site.distribution.map(({ count, score }) => <li key={score}>{`${score / 10}점 ${count.toLocaleString("ko-KR")}명`}</li>)}
      </ol>
    </div>}
    {rankings.length > 0 && <ul aria-label="순위" className={heroStyles.ratingRanks}>
      {/* A top ten in any period stands out from the rest. */}
      {rankings.map((ranking) => <li className={cx(ranking.rank <= 10 && heroStyles.ratingTop)} key={rankingLabel(ranking)}>{rankingLabel(ranking)}</li>)}
    </ul>}
    {site.counts.length > 0 && <dl className={heroStyles.ratingCounts}>
      {counts.listed !== undefined && <div><dt>목록에 담은 사람</dt><dd>{compactCount.format(counts.listed)}명</dd></div>}
      {counts.favourites !== undefined && <div><dt>즐겨찾기</dt><dd>{compactCount.format(counts.favourites)}명</dd></div>}
    </dl>}
    {site.url && <a className={heroStyles.ratingLink} href={site.url} rel="noreferrer" target="_blank">
      {name}에서 보기 <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
    </a>}
  </>;
}

/** "역대 TV 시리즈 평점 1위", "2023년 가을 TV 시리즈 인기 1위". */
export function rankingLabel({ format, kind, rank, season, year }: RatingSite["rankings"][number]) {
  const period = year === null ? "역대" : season ? `${year}년 ${getSeasonLabel(season)}` : `${year}년`;
  const scope = format ? mediaFormatLabels[format] ?? format : "";
  return [period, scope, kind === "rated" ? "평점" : "인기", `${rank}위`].filter(Boolean).join(" ");
}
