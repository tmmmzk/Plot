import { useT, type Translate } from "../../i18n";
import { faArrowUpRightFromSquare, faChevronDown, faStar } from "@fortawesome/free-solid-svg-icons";
import { useQueries } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";

import { getRating } from "../../api/catalog";
import { ApiError } from "../../api/client";
import { HoverShareBar } from "../../components/charts/HoverShareBar";
import { LoadingSpinner, Popover, type PopoverPanel, Reveal, usePopover } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { normalizeCommunityScore } from "../../lib/format";
import { type TrackingStatus, getProviderName, getSeasonLabel, mediaFormatLabels, statusChartColors, statusLabels, statusOrder } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaItem } from "../../types/library";
import type { Rating } from "../../types/media";
import heroStyles from "./detail-hero.module.css";

// Both catalog and library works name their rating sources the same way.
export type ProviderScoreWork = Pick<MediaItem, "media_type"> & {
  source: Pick<MediaItem["source"], "provider" | "id" | "rating_sources">;
};

// The chart library loads only when a popover first shows the spread.
const HoverBars = lazy(() => import("../../components/charts/HoverBars"));
const DISTRIBUTION_HEIGHT = 110;

const compactCount = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 });

// The sites' logos, as the settings' credits show them.
const siteLogos: Record<Rating["source"], string> = {
  anilist: "/assets/logo-anilist.svg",
  myanimelist: "/assets/logo-myanimelist.svg"
};

/** The provider's score card in the hero; for a work with rating sources, it opens what they tell of it. */
export function ProviderScoreCard({ item, score }: { item: ProviderScoreWork; score: number | null }) {
  const t = useT();
  const source = getProviderName(t, item.source.provider);
  const popover = usePopover();
  const value = <>
    <em>{source} 평점</em>
    {/* "/ 10" stays in the number's line, on its baseline, as it does in the card for the user's own score. */}
    <span className={heroStyles.scoreValue}><FontAwesomeIcon icon={faStar} /><strong>{score === null ? "-" : score.toFixed(1)}<small>{" / 10"}</small></strong></span>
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

function RatingPopover({ item, panel, source }: { item: ProviderScoreWork; panel: PopoverPanel; source: string }) {
  const panelRef = useRef<HTMLDivElement>(null);
  // One site's details open at a time; the popover opens on the sites' summaries.
  const [openSite, setOpenSite] = useState<Rating["source"] | null>(null);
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
    <Popover busy={queries.some((query) => query.isPending)} className={cx(heroStyles.scorePopover, heroStyles.ratingPopover)} label={`${source} 평점 상세`} panel={panel} panelRef={panelRef} tabIndex={-1}>
      {/* A row keeps its place while its source answers, so the rows do not jump as answers come. */}
      <ul aria-label="평점 사이트" className={heroStyles.ratingSites}>
        {queries.map((query, index) => {
          const ratingSource = item.source.rating_sources[index];
          if (query.data) return (
            <RatingSiteRow key={ratingSource} onToggle={() => setOpenSite((current) => current === ratingSource ? null : ratingSource)} open={openSite === ratingSource} rating={query.data} />
          );
          if (query.error && notFound(query.error)) return null;
          return <PendingSiteRow failed={!!query.error} key={ratingSource} source={ratingSource} />;
        })}
      </ul>
      {queries.every((query) => query.error && notFound(query.error)) && <span className={heroStyles.ratingNote}>평점 사이트에 이 작품의 평점이 없어요</span>}
    </Popover>
  );
}

// A source that does not know the work just has nothing to show.
function notFound(error: Error) {
  return error instanceof ApiError && error.status === 404;
}

/** A site's logo and name, as each row starts. */
function SiteName({ site }: { site: Rating["source"] }) {
  const t = useT();
  return <>
    <img alt="" className={heroStyles.ratingSiteLogo} src={siteLogos[site]} />
    <span className={heroStyles.ratingSiteName}>{getProviderName(t, site)}</span>
  </>;
}

/** A source still answering, or one that could not. */
function PendingSiteRow({ failed, source }: { failed: boolean; source: Rating["source"] }) {
  const t = useT();
  return (
    <li className={heroStyles.ratingSite}>
      <div className={heroStyles.ratingSiteSummary}>
        <SiteName site={source} />
        {failed
          ? <span className={heroStyles.ratingNote}>불러오지 못했어요</span>
          : <LoadingSpinner label={`${getProviderName(t, source)} 평점을 불러오는 중입니다`} />}
      </div>
    </li>
  );
}

/** A site's score on one line, which opens on how it was scored. */
function RatingSiteRow({ onToggle, open, rating }: { onToggle: () => void; open: boolean; rating: Rating }) {
  const detailsId = useId();
  const score = rating.score ? normalizeCommunityScore(rating.score.value, rating.score.scale) : null;
  return (
    <li className={heroStyles.ratingSite}>
      <button aria-controls={detailsId} aria-expanded={open} className={heroStyles.ratingSiteSummary} onClick={onToggle} type="button">
        <SiteName site={rating.source} />
        <span className={heroStyles.ratingSiteScore}>
          <strong>{score != null ? score.toFixed(1) : "-"}</strong><small>/ 10</small>
        </span>
        {!!rating.scored && <span className={heroStyles.ratingSiteCount}>{compactCount.format(rating.scored)}명</span>}
        <FontAwesomeIcon className={heroStyles.ratingSiteChevron} icon={faChevronDown} />
      </button>
      <Reveal id={detailsId} open={open}>
        <RatingDetails rating={rating} />
      </Reveal>
    </li>
  );
}

function RatingDetails({ rating }: { rating: Rating }) {
  const t = useT();
  const name = getProviderName(t, rating.source);
  const score = rating.score ? normalizeCommunityScore(rating.score.value, rating.score.scale) : null;
  const mean = rating.mean ? normalizeCommunityScore(rating.mean.value, rating.mean.scale) : null;
  const spread = rating.distribution.reduce((sum, item) => sum + item.count, 0);
  const rankings = [...rating.rankings].sort((left, right) => Number(left.kind === "popular") - Number(right.kind === "popular"));
  return (
    <div className={heroStyles.ratingDetails}>
      {rating.scored
        ? <span className={heroStyles.ratingNote}>{rating.scored.toLocaleString("ko-KR")}명이 점수를 매겼어요</span>
        : <span className={heroStyles.ratingNote}>아직 점수를 매긴 사람이 없어요</span>}
      {/* The plain mean shows only when the weighting moved it, or when it is all there is. */}
      {mean != null && mean.toFixed(1) !== score?.toFixed(1) && <span className={heroStyles.ratingNote}>단순 평균 {mean.toFixed(1)}</span>}
      {spread > 0 && <div>
        <Suspense fallback={<div style={{ height: DISTRIBUTION_HEIGHT }} />}>
          <HoverBars
            data={rating.distribution.map(({ count, score }) => ({ label: String(score / 10), value: count, highlight: true }))}
            format={(count) => `${count.toLocaleString("ko-KR")}명 · ${Math.round(count / spread * 100)}%`}
            formatLabel={(label) => `${label}점`}
            height={DISTRIBUTION_HEIGHT}
          />
        </Suspense>
        {/* The chart answers the pointer; the same counts are read out from this list. */}
        <ol aria-label="점수 분포" className="srOnly">
          {rating.distribution.map(({ count, score }) => <li key={score}>{`${score / 10}점 ${count.toLocaleString("ko-KR")}명`}</li>)}
        </ol>
      </div>}
      {rating.statuses && <StatusSpread statuses={rating.statuses} />}
      {rankings.length > 0 && <ul aria-label="순위" className={heroStyles.ratingRanks}>
        {/* A top ten in any period stands out from the rest. */}
        {rankings.map((ranking) => <li className={cx(ranking.rank <= 10 && heroStyles.ratingTop)} key={rankingLabel(t, ranking)}>{rankingLabel(t, ranking)}</li>)}
      </ul>}
      {(rating.listed !== null || rating.favourites !== null) && <dl className={heroStyles.ratingCounts}>
        {rating.listed !== null && <div><dt>목록에 담은 사람</dt><dd>{compactCount.format(rating.listed)}명</dd></div>}
        {rating.favourites !== null && <div><dt>즐겨찾기</dt><dd>{compactCount.format(rating.favourites)}명</dd></div>}
      </dl>}
      {rating.url && <a className={heroStyles.ratingLink} href={rating.url} rel="noreferrer" target="_blank">
        {name}에서 보기 <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
      </a>}
    </div>
  );
}

/** How the site's users keep the work on their lists, in the colours the stats screen gives Plot's own statuses. */
function StatusSpread({ statuses }: { statuses: NonNullable<Rating["statuses"]> }) {
  const t = useT();
  const total = statusOrder.reduce((sum, status) => sum + statuses[status], 0);
  if (!total) return null;
  const share = (status: TrackingStatus) => Math.round(statuses[status] / total * 100);
  return (
    <div className={heroStyles.ratingStatuses}>
      {/* The bar names each share on hover, as the score chart does; the same counts are read out from the list. */}
      <HoverShareBar
        data={statusOrder.map((status) => ({ key: status, label: statusLabels(t)[status], value: statuses[status], color: statusChartColors[status] }))}
        format={(count, part) => `${count.toLocaleString("ko-KR")}명 · ${Math.round(part * 100)}%`}
      />
      <ul aria-label="기록 상태" className={heroStyles.ratingStatusList}>
        {statusOrder.map((status) => <li key={status}>
          <span aria-hidden="true" className={heroStyles.ratingStatusDot} style={{ background: statusChartColors[status] }} />
          {statusLabels(t)[status]} <strong>{compactCount.format(statuses[status])}명</strong> <small>{share(status)}%</small>
        </li>)}
      </ul>
    </div>
  );
}

/** "역대 TV 시리즈 평점 1위", "2023년 가을 TV 시리즈 인기 1위". */
export function rankingLabel(t: Translate, { format, kind, rank, season, year }: Rating["rankings"][number]) {
  const period = year === null ? "역대" : season ? `${year}년 ${getSeasonLabel(t, season)}` : `${year}년`;
  const scope = format ? mediaFormatLabels(t)[format] ?? format : "";
  return [period, scope, kind === "rated" ? "평점" : "인기", `${rank}위`].filter(Boolean).join(" ");
}
