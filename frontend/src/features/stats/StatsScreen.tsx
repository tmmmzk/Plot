import { faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useMemo } from "react";

import { getStatsReplay, getStatsSummary } from "../../api/activity";
import { DitherBackdrop, plotColors } from "../../components/dither/DitherBackdrop";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { type TrackingStatus, mediaTypes, statusLabels, statusOrder } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { ScoreRankingPanel, StatsSummaryCards } from "./StatsPanels";
import type { StatsSummary } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { LoadingSpinner, Notice, PageHeading } from "../../components/ui";
import { cx } from "../../lib/cx";
import statsStyles from "./stats.module.css";

const StatsCharts = lazy(() => import("./StatsCharts"));

const statsMediaColors: Record<string, string> = {
  movie: "#55616d",
  tv: "#6d7985",
  anime: "#84909a",
  manga: "#9ca6ae",
  game: "#b1b8be",
  book: "#c7cccf"
};

const statsStatusColors: Record<TrackingStatus, string> = {
  planned: "#b7aa91",
  in_progress: "#778a9c",
  completed: "#7d9182",
  paused: "#a4a4a4",
  dropped: "#a68383"
};

const mediaSeries = mediaTypes.map((type) => ({ key: type.value, label: type.label, color: statsMediaColors[type.value] }));
const statusSeries = statusOrder.map((status) => ({ key: status, label: statusLabels[status], color: statsStatusColors[status] }));

export function StatsScreen({ entriesById, onOpenReplay, preferences }: {
  entriesById: Map<number, LibraryRecord>;
  onOpenReplay: () => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const summaryQuery = useQuery({ queryKey: queryKeys.stats.summary, queryFn: getStatsSummary });
  const replayYear = new Date().getFullYear();
  // Reaching for the banner fetches this year's Replay, so it is usually there by the time the page opens.
  const prefetchReplay = () => {
    void queryClient.prefetchQuery({ queryKey: queryKeys.stats.replay(replayYear), queryFn: () => getStatsReplay(replayYear) });
  };
  const summary = summaryQuery.data;
  const charts = useMemo(() => summary && chartData(summary), [summary]);
  // The server ranks the records by its scores; the library list has what each one shows.
  const ranking = useMemo(
    () => summary?.score_ranking.flatMap(({ id, score }) => {
      const record = entriesById.get(id);
      return record ? [{ record, score }] : [];
    }) ?? [],
    [entriesById, summary]
  );

  return (
    <section className={cx("pageScreen", "utilityPage", "statsScreen", statsStyles.page)}>
      <PageHeading title="통계" />
      {/* Replay's way in: a long box over Plot's dithered colors turning into the panel color on the right, named as the
      Replay screen's title. */}
      <button className={statsStyles.replayBanner} onClick={onOpenReplay} onFocus={prefetchReplay} onPointerEnter={prefetchReplay} type="button">
        <DitherBackdrop colors={plotColors} fade="right" />
        <strong>{replayYear} Replay</strong>
        <span>
          <span className={statsStyles.replayHint}>한 해의 기록 돌아보기</span>
          <FontAwesomeIcon icon={faChevronRight} />
        </span>
      </button>
      {summaryQuery.isLoading && <div className={statsStyles.chartsLoading}><LoadingSpinner label="통계 불러오는 중" /></div>}
      {summaryQuery.error && <Notice state="error">{summaryQuery.error.message}</Notice>}
      {summary && charts && (
        <>
          <StatsSummaryCards locale={preferences.locale} summary={summary} />
          <Suspense fallback={<div className={statsStyles.chartsLoading}><LoadingSpinner label="통계 차트 불러오는 중" /></div>}>
            <StatsCharts {...charts} mediaSeries={mediaSeries} statusSeries={statusSeries} />
          </Suspense>
          <ScoreRankingPanel entries={ranking} />
        </>
      )}
    </section>
  );
}

function chartData({ score_distribution: scores, status_counts: statuses }: StatsSummary) {
  const count = <T extends { count: number }>(rows: T[], matches: (row: T) => boolean) => (
    rows.reduce((sum, row) => matches(row) ? sum + row.count : sum, 0)
  );
  return {
    mediaRatio: mediaTypes
      .map((type) => ({ key: type.value, name: type.label, value: count(statuses, (row) => row.category === type.value) }))
      .filter((entry) => entry.value > 0),
    progressRatio: statusOrder
      .map((status) => ({ key: status, name: statusLabels[status], value: count(statuses, (row) => row.status === status) }))
      .filter((entry) => entry.value > 0),
    mediaStatus: mediaTypes.map((type) => ({
      name: type.label,
      ...Object.fromEntries(statusOrder.map((status) => [
        status, count(statuses, (row) => row.category === type.value && row.status === status)
      ]))
    })),
    scoreDistribution: Array.from({ length: 11 }, (_, score) => ({
      score: String(score),
      ...Object.fromEntries(mediaTypes.map((type) => [
        type.value, count(scores, (row) => row.category === type.value && row.score_point === score)
      ]))
    }))
  };
}
