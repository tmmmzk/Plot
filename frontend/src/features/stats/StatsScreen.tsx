import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useMemo } from "react";

import { getStatsSummary } from "../../api/activity";
import { mediaTypes, statusLabels, statusOrder } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { ScoreRankingPanel, StatsSummaryCards } from "./StatsPanels";
import { countRows, mediaRatio, mediaSeries, scoreDistribution, statusSeries } from "./statsSeries";
import type { StatsSummary } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, LoadingSpinner, Notice, PageHeading } from "../../components/ui";

const StatsCharts = lazy(() => import("./StatsCharts"));

export function StatsScreen({ entriesById, onOpenReplay, preferences }: {
  entriesById: Map<number, LibraryRecord>;
  onOpenReplay: () => void;
  preferences: UserPreferences;
}) {
  const summaryQuery = useQuery({ queryKey: queryKeys.stats.summary, queryFn: getStatsSummary });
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
    <section className="pageScreen utilityPage statsScreen statsPage">
      <PageHeading actions={<ActionButton onClick={onOpenReplay} size="compact">Replay</ActionButton>} title="통계" />
      {summaryQuery.isLoading && <div className="statsChartsLoading"><LoadingSpinner label="통계 불러오는 중" /></div>}
      {summaryQuery.error && <Notice state="error">{summaryQuery.error.message}</Notice>}
      {summary && charts && (
        <>
          <StatsSummaryCards locale={preferences.locale} summary={summary} />
          <Suspense fallback={<div className="statsChartsLoading"><LoadingSpinner label="통계 차트 불러오는 중" /></div>}>
            <StatsCharts {...charts} mediaSeries={mediaSeries} statusSeries={statusSeries} />
          </Suspense>
          <ScoreRankingPanel entries={ranking} />
        </>
      )}
    </section>
  );
}

function chartData({ score_distribution: scores, status_counts: statuses }: StatsSummary) {
  return {
    mediaRatio: mediaRatio(statuses),
    progressRatio: statusOrder
      .map((status) => ({ key: status, name: statusLabels[status], value: countRows(statuses, (row) => row.status === status) }))
      .filter((entry) => entry.value > 0),
    mediaStatus: mediaTypes.map((type) => ({
      name: type.label,
      ...Object.fromEntries(statusOrder.map((status) => [
        status, countRows(statuses, (row) => row.category === type.value && row.status === status)
      ]))
    })),
    scoreDistribution: scoreDistribution(scores)
  };
}
