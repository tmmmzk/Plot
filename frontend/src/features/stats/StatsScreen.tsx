import { useT, type Translate } from "../../i18n";
import { faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useMemo } from "react";

import { getStatsReplay, getStatsSummary } from "../../api/activity";
import { DitherBackdrop, plotColors } from "../../components/dither/DitherBackdrop";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { mediaCategories, statusChartColors, statusLabels, statusOrder } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { ScoreRankingPanel, StatsSummaryCards } from "./StatsPanels";
import type { StatsSummary } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { LoadingSpinner, Notice, PageHeading, PageScreen } from "../../components/ui";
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

const mediaSeries = (t: Translate) => (mediaCategories(t).map((type) => ({ key: type.value, label: type.label, color: statsMediaColors[type.value] })));
const statusSeries = (t: Translate) => (statusOrder.map((status) => ({ key: status, label: statusLabels(t)[status], color: statusChartColors[status] })));

export function StatsScreen({ entriesById, onOpenReplay, preferences }: {
  entriesById: Map<number, LibraryRecord>;
  onOpenReplay: () => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const summaryQuery = useQuery({ queryKey: queryKeys.stats.summary, queryFn: getStatsSummary });
  const replayYear = new Date().getFullYear();
  // Reaching for the banner fetches this year's Replay, so it is usually there by the time the page opens.
  const prefetchReplay = () => {
    void queryClient.prefetchQuery({ queryKey: queryKeys.stats.replay(replayYear), queryFn: () => getStatsReplay(replayYear) });
  };
  const summary = summaryQuery.data;
  const charts = useMemo(() => summary && chartData(t, summary), [t, summary]);
  // The server ranks the records by its scores; the library list has what each one shows.
  const ranking = useMemo(
    () => summary?.score_ranking.flatMap(({ id, score }) => {
      const record = entriesById.get(id);
      return record ? [{ record, score }] : [];
    }) ?? [],
    [entriesById, summary]
  );

  return (
    <PageScreen className={statsStyles.page} utility>
      <PageHeading title={t("stats.screen.title")} />
      {/* Replay's way in: a long box over Plot's dithered colors turning into the panel color on the right, named as the
      Replay screen's title. */}
      <button className={statsStyles.replayBanner} onClick={onOpenReplay} onFocus={prefetchReplay} onPointerEnter={prefetchReplay} type="button">
        <DitherBackdrop colors={plotColors} fade="right" />
        <strong>{replayYear} Replay</strong>
        <span>
          <span className={statsStyles.replayHint}>{t("stats.screen.replayHint")}</span>
          <FontAwesomeIcon icon={faChevronRight} />
        </span>
      </button>
      {summaryQuery.isLoading && <div className={statsStyles.chartsLoading}><LoadingSpinner label={t("stats.screen.loading")} /></div>}
      {summaryQuery.error && <Notice state="error">{summaryQuery.error.message}</Notice>}
      {summary && charts && (
        <>
          <StatsSummaryCards locale={preferences.locale} summary={summary} />
          <Suspense fallback={<div className={statsStyles.chartsLoading}><LoadingSpinner label={t("stats.screen.chartsLoading")} /></div>}>
            <StatsCharts {...charts} mediaSeries={mediaSeries(t)} statusSeries={statusSeries(t)} />
          </Suspense>
          <ScoreRankingPanel entries={ranking} />
        </>
      )}
    </PageScreen>
  );
}

function chartData(t: Translate, { score_distribution: scores, status_counts: statuses }: StatsSummary) {
  const count = <T extends { count: number }>(rows: T[], matches: (row: T) => boolean) => (
    rows.reduce((sum, row) => matches(row) ? sum + row.count : sum, 0)
  );
  return {
    mediaRatio: mediaCategories(t)
      .map((type) => ({ key: type.value, name: type.label, value: count(statuses, (row) => row.category === type.value) }))
      .filter((entry) => entry.value > 0),
    progressRatio: statusOrder
      .map((status) => ({ key: status, name: statusLabels(t)[status], value: count(statuses, (row) => row.status === status) }))
      .filter((entry) => entry.value > 0),
    mediaStatus: mediaCategories(t).map((type) => ({
      name: type.label,
      ...Object.fromEntries(statusOrder.map((status) => [
        status, count(statuses, (row) => row.category === type.value && row.status === status)
      ]))
    })),
    scoreDistribution: Array.from({ length: 11 }, (_, score) => ({
      score: String(score),
      ...Object.fromEntries(mediaCategories(t).map((type) => [
        type.value, count(scores, (row) => row.category === type.value && row.score_point === score)
      ]))
    }))
  };
}
