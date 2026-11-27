import { useT, type Translate } from "../../i18n";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { PosterSeasonBadge } from "../../components/poster/PosterLayout";
import { getStatsRanking } from "../../api/activity";
import { ActionButton, LoadingSpinner, Notice, OverflowText, Select } from "../../components/ui";
import { getTrackingNumber, playthroughLabel } from "../../lib/librarySelectors";
import { getCategoryLabel, mediaCategories } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaCategory } from "../../types/media";
import type { StatsRanking, StatsSummary } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import statsStyles from "./stats.module.css";

const ALL_CATEGORIES = "__all_categories__";

type StatsSummaryCardsProps = {
  locale: UserPreferences["locale"];
  summary: StatsSummary;
};

type ScoredRecord = StatsRanking["items"][number];

type RankedRecord = ScoredRecord & {
  rank: number;
  showRank: boolean;
};

/** Compact completion, score, and time summaries at the top of the stats page. */
export function StatsSummaryCards({ locale, summary }: StatsSummaryCardsProps) {
  const t = useT();
  return (
    <dl aria-label={t("stats.summary.label")} className={cx(statsStyles.summary, statsStyles.overviewSummary)}>
      <SummaryCard label={t("stats.summary.completed")} secondaryValue={`/ ${summary.work_count}`} value={summary.completed_count.toLocaleString(locale)} />
      <SummaryCard label={t("detail.metadata.averageScore")} secondaryValue="/ 10" value={summary.average_score === null ? "-" : summary.average_score.toFixed(1)} />
      {/* Progress times runtime, and some runtimes come from one episode, so this is an estimate. */}
      <SummaryCard label={t("stats.summary.estimatedTime")} unit={t("lists.rules.minuteUnit")} value={Math.round(summary.recorded_minutes).toLocaleString(locale)} />
    </dl>
  );
}

// The panel shows the first ten; the dialog reads its own longer pages.
const RANKING_SHOWN = 10;
const RANKING_PAGE = 50;

/** The server's score ranking, of all categories or one; the categories to pick from are the ones with scores. */
export function ScoreRankingPanel({ categories }: { categories: MediaCategory[] }) {
  const t = useT();
  const headingId = useId();
  const filterId = useId();
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_CATEGORIES);
  const [rankingDialogOpen, setRankingDialogOpen] = useState(false);
  const availableCategories = useMemo(() => sortCategories(t, categories), [t, categories]);
  const category = availableCategories.find((type) => type === selectedCategory) ?? null;
  const ranking = useQuery({
    queryKey: queryKeys.stats.ranking(category, "top"),
    queryFn: ({ signal }) => getStatsRanking(category, 0, RANKING_SHOWN, signal)
  });
  const shownItems = useMemo(() => addRanks(ranking.data?.items ?? []), [ranking.data]);
  const total = ranking.data?.total ?? 0;

  return (
    <section aria-labelledby={headingId} className={statsStyles.panel}>
      <header className={statsStyles.header}>
        <h2 id={headingId}>{t("stats.ranking.title")}</h2>
        <label className={statsStyles.filter} htmlFor={filterId}>
          <span className="srOnly">{t("stats.ranking.category")}</span>
          <Select
            aria-label={t("stats.ranking.category")}
            className={statsStyles.filterSelect}
            disabled={!availableCategories.length}
            id={filterId}
            onChange={(event) => setSelectedCategory(event.target.value)}
            value={category ?? ALL_CATEGORIES}
          >
            <option value={ALL_CATEGORIES}>{t("stats.ranking.allCategories")}</option>
            {availableCategories.map((type) => (
              <option key={type} value={type}>{getCategoryLabel(t, type)}</option>
            ))}
          </Select>
        </label>
      </header>

      {ranking.isPending ? (
        <div className={statsStyles.rankingLoading}><LoadingSpinner label={t("stats.ranking.loading")} /></div>
      ) : ranking.isError && !ranking.data ? (
        <RankingError message={ranking.error.message} onRetry={() => void ranking.refetch()} />
      ) : shownItems.length ? (
        <>
          <RankingList items={shownItems} />
          {total > shownItems.length && (
            <ActionButton
              aria-label={t("stats.ranking.showAll", { count: total })}
              className={statsStyles.rankingMore}
              onClick={() => setRankingDialogOpen(true)}
            >{t("stats.ranking.more")}</ActionButton>
          )}
        </>
      ) : (
        <Notice>{category ? t("stats.ranking.emptyCategory") : t("stats.ranking.empty")}</Notice>
      )}
      {/* A category seen before is read again alone, so its failure is told here rather than by the summary's. */}
      {ranking.isRefetchError && <RankingError message={ranking.error.message} onRetry={() => void ranking.refetch()} />}

      <DialogPresence>{rankingDialogOpen && ranking.data && (
        <DialogFrame className={statsStyles.rankingDialog} onClose={() => setRankingDialogOpen(false)} title={t("stats.ranking.title")}>
          <RankingPages category={category} first={ranking.data} />
        </DialogFrame>
      )}</DialogPresence>
    </section>
  );
}

/**
 * The dialog's ranking, read in its own pages from the top and dropped once the dialog is gone, so the panel's read
 * again stays one request. Until the first page comes the panel's rows show. The next page is read as the end comes into
 * view, after a read again has finished: a page of the new order after pages of the old one can repeat or skip a work.
 * A failed read stops it until retried.
 */
function RankingPages({ category, first }: { category: MediaCategory | null; first: StatsRanking }) {
  const t = useT();
  const endRef = useRef<HTMLDivElement | null>(null);
  const pages = useInfiniteQuery({
    queryKey: queryKeys.stats.ranking(category, "all"),
    queryFn: ({ pageParam, signal }) => getStatsRanking(category, pageParam, RANKING_PAGE, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    placeholderData: { pages: [first], pageParams: [0] },
    gcTime: 0
  });
  const items = useMemo(() => addRanks(pages.data?.pages.flatMap((page) => page.items) ?? []), [pages.data]);
  const { error, fetchNextPage, hasNextPage, isError, isFetching, isFetchingNextPage, isFetchNextPageError, refetch } = pages;
  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasNextPage || isFetching || isError) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage();
    }, { rootMargin: "240px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isError, isFetching]);
  return (
    <>
      <RankingList items={items} />
      {isFetchingNextPage && <div className={statsStyles.rankingLoading}><LoadingSpinner label={t("stats.ranking.loading")} /></div>}
      {isError && <RankingError message={error.message} onRetry={() => void (isFetchNextPageError ? fetchNextPage() : refetch())} />}
      <div aria-hidden="true" ref={endRef} />
    </>
  );
}

function RankingError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div className={statsStyles.rankingLoading}>
      <Notice state="error">{message}</Notice>
      <ActionButton size="compact" onClick={onRetry}>{t("app.retry")}</ActionButton>
    </div>
  );
}

function SummaryCard({ label, secondaryValue, unit, value }: { label: string; secondaryValue?: string; unit?: string; value: string }) {
  return (
    <div className={statsStyles.summaryCard}>
      <dt>{label}</dt>
      <dd>
        <strong>{value}</strong>
        {(secondaryValue || unit) && <span>{secondaryValue || unit}</span>}
      </dd>
    </div>
  );
}

function Poster({ item: { item } }: { item: LibraryRecord }) {
  const t = useT();
  return item.images.poster.url ? (
    <img alt="" className={statsStyles.poster} loading="lazy" src={item.images.poster.url} />
  ) : (
    <span aria-hidden="true" className={cx(statsStyles.poster, statsStyles.posterFallback)}>
      {getCategoryLabel(t, item.classification.effective).slice(0, 2)}
    </span>
  );
}

function RankingList({ items }: { items: RankedRecord[] }) {
  const t = useT();
  return (
    <ol className={statsStyles.rankingList}>
      {items.map(({ record, rank, score, showRank }) => (
        <li className={statsStyles.rankingRow} key={record.id}>
          <span aria-label={t("detail.rating.rank", { rank })} className={statsStyles.rank}>
            {showRank ? rank : <span className="srOnly">{t("detail.rating.rank", { rank })}</span>}
          </span>
          <Poster item={record} />
          <div className={statsStyles.rankingCopy}>
            <div className={statsStyles.rankingTitle}>
              <OverflowText as="strong" tooltip={record.item.title}>{record.item.title}</OverflowText>
              {getTrackingNumber(record) > 1 && <PosterSeasonBadge>{playthroughLabel(t, record.item.media_type, getTrackingNumber(record))}</PosterSeasonBadge>}
            </div>
            <span>{getCategoryLabel(t, record.item.classification.effective)}</span>
          </div>
          <b aria-label={t("common.librarySelectors.score", { value: score.toFixed(1) })} className={statsStyles.score}>
            {score.toFixed(1)}
          </b>
        </li>
      ))}
    </ol>
  );
}

function addRanks(items: ScoredRecord[]): RankedRecord[] {
  let rank = 0;
  return items.map((item, index) => {
    const showRank = index === 0 || item.score !== items[index - 1].score;
    if (showRank) rank += 1;
    return { ...item, rank, showRank };
  });
}

/** The categories with scores, in the app's order. */
function sortCategories(t: Translate, categories: MediaCategory[]) {
  return mediaCategories(t).map(({ value }) => value).filter((value) => categories.includes(value));
}
