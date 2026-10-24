import { faArrowUpRightFromSquare, faChevronDown, faStar } from "@fortawesome/free-solid-svg-icons";
import { useQueries } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";

import { getRating } from "../../api/catalog";
import { ApiError } from "../../api/client";
import { LoadingSpinner, Reveal } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { normalizeCommunityScore } from "../../lib/format";
import { getProviderName, getSeasonLabel, mediaFormatLabels } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaItem } from "../../types/library";
import type { Rating, RatingSite } from "../../types/media";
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

// The sites' logos, as the settings' credits show them.
const siteLogos: Record<RatingSite["site"], string> = {
  anilist: "/assets/logo-anilist.svg",
  myanimelist: "/assets/logo-myanimelist.svg"
};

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
  // One site's details open at a time; the popover opens on the sites' summaries.
  const [openSite, setOpenSite] = useState<RatingSite["site"] | null>(null);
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
      {/* A row keeps its place while its source answers, so the rows do not jump as answers come. */}
      <ul aria-label="평점 사이트" className={heroStyles.ratingSites}>
        {queries.map((query, index) => {
          const ratingSource = item.source.rating_sources[index];
          if (query.data) return query.data.sites.map((site) => (
            <RatingSiteRow key={site.site} onToggle={() => setOpenSite((current) => current === site.site ? null : site.site)} open={openSite === site.site} site={site} />
          ));
          if (query.error && notFound(query.error)) return null;
          return <PendingSiteRow failed={!!query.error} key={ratingSource} source={ratingSource} />;
        })}
      </ul>
      {queries.every((query) => query.error && notFound(query.error)) && <span className={heroStyles.ratingNote}>평점 사이트에 이 작품의 평점이 없어요</span>}
    </HeroPopover>
  );
}

// A source that does not know the work just has nothing to show.
function notFound(error: Error) {
  return error instanceof ApiError && error.status === 404;
}

/** A site's logo and name, as each row starts. */
function SiteName({ site }: { site: Rating["source"] }) {
  return <>
    <img alt="" className={heroStyles.ratingSiteLogo} src={siteLogos[site]} />
    <span className={heroStyles.ratingSiteName}>{getProviderName(site)}</span>
  </>;
}

/** A source still answering, or one that could not. */
function PendingSiteRow({ failed, source }: { failed: boolean; source: Rating["source"] }) {
  return (
    <li className={heroStyles.ratingSite}>
      <div className={heroStyles.ratingSiteSummary}>
        <SiteName site={source} />
        {failed
          ? <span className={heroStyles.ratingNote}>불러오지 못했어요</span>
          : <LoadingSpinner label={`${getProviderName(source)} 평점을 불러오는 중입니다`} />}
      </div>
    </li>
  );
}

/** A site's score on one line, which opens on how it was scored. */
function RatingSiteRow({ onToggle, open, site }: { onToggle: () => void; open: boolean; site: RatingSite }) {
  const detailsId = useId();
  const averageScore = site.scores.find((item) => item.kind === "average");
  const average = averageScore ? normalizeCommunityScore(averageScore.value, averageScore.scale) : null;
  const total = scoredCount(site);
  return (
    <li className={heroStyles.ratingSite}>
      <button aria-controls={detailsId} aria-expanded={open} className={heroStyles.ratingSiteSummary} onClick={onToggle} type="button">
        <SiteName site={site.site} />
        <span className={heroStyles.ratingSiteScore}>
          <strong>{average != null ? average.toFixed(1) : "-"}</strong><small>/ 10</small>
        </span>
        {total > 0 && <span className={heroStyles.ratingSiteCount}>{compactCount.format(total)}명</span>}
        <FontAwesomeIcon className={heroStyles.ratingSiteChevron} icon={faChevronDown} />
      </button>
      <Reveal id={detailsId} open={open}>
        <RatingDetails site={site} />
      </Reveal>
    </li>
  );
}

// How many scored: the spread's total, or the count a site without a spread gives beside its average.
function scoredCount(site: RatingSite) {
  const spread = site.distribution.reduce((sum, item) => sum + item.count, 0);
  return spread || (site.scores.find((item) => item.kind === "average")?.count ?? 0);
}

function RatingDetails({ site }: { site: RatingSite }) {
  const name = getProviderName(site.site);
  const averageScore = site.scores.find((item) => item.kind === "average");
  const meanScore = site.scores.find((item) => item.kind === "mean");
  const average = averageScore ? normalizeCommunityScore(averageScore.value, averageScore.scale) : null;
  const mean = meanScore ? normalizeCommunityScore(meanScore.value, meanScore.scale) : null;
  const spread = site.distribution.reduce((sum, item) => sum + item.count, 0);
  const total = scoredCount(site);
  const counts = Object.fromEntries(site.counts.map((item) => [item.kind, item.count]));
  const rankings = [...site.rankings].sort((left, right) => Number(left.kind === "popular") - Number(right.kind === "popular"));
  return (
    <div className={heroStyles.ratingDetails}>
      {total > 0
        ? <span className={heroStyles.ratingNote}>{total.toLocaleString("ko-KR")}명이 점수를 매겼어요</span>
        : <span className={heroStyles.ratingNote}>아직 점수를 매긴 사람이 없어요</span>}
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
    </div>
  );
}

/** "역대 TV 시리즈 평점 1위", "2023년 가을 TV 시리즈 인기 1위". */
export function rankingLabel({ format, kind, rank, season, year }: RatingSite["rankings"][number]) {
  const period = year === null ? "역대" : season ? `${year}년 ${getSeasonLabel(season)}` : `${year}년`;
  const scope = format ? mediaFormatLabels[format] ?? format : "";
  return [period, scope, kind === "rated" ? "평점" : "인기", `${rank}위`].filter(Boolean).join(" ");
}
