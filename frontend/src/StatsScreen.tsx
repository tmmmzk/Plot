import { lazy, Suspense } from "react";

import { type TrackingStatus, getMediaTypeLabel, mediaTypes, statusLabels, statusOrder } from "./media";
import StatsActivityHeatmap from "./StatsActivityHeatmap";
import StatsPanels, { StatsSummaryCards } from "./StatsPanels";
import type { LibrarySummary, UserPreferences } from "./types";
import { LoadingSpinner, PageHeading } from "./ui";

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

export function StatsScreen({ library, onOpenDetail, preferences, trackingEntries }: { library: LibrarySummary[]; onOpenDetail: (entryId: number, entry?: LibrarySummary) => void; preferences: UserPreferences; trackingEntries: LibrarySummary[] }) {
  const scored = library.filter((item) => item.score !== null);
  const mediaRatio = mediaTypes
    .map((type) => ({ key: type.value, name: type.label, value: library.filter((item) => item.media_type === type.value).length }))
    .filter((entry) => entry.value > 0);
  const progressRatio = statusOrder
    .map((status) => ({ key: status, name: statusLabels[status], value: library.filter((item) => item.status === status).length }))
    .filter((entry) => entry.value > 0);
  const mediaStatus = mediaTypes.map((type) => ({
    name: type.label,
    ...Object.fromEntries(statusOrder.map((status) => [status, library.filter((item) => item.media_type === type.value && item.status === status).length]))
  }));
  const scoreDistribution = Array.from({ length: 11 }, (_, score) => ({
    score: String(score),
    ...Object.fromEntries(
      mediaTypes.map((type) => [
        type.value,
        scored.filter((item) => item.media_type === type.value && Math.round(item.score ?? 0) === score).length
      ])
    )
  }));
  const mediaSeries = mediaTypes.map((type) => ({ key: type.value, label: type.label, color: statsMediaColors[type.value] }));
  const statusSeries = statusOrder.map((status) => ({ key: status, label: statusLabels[status], color: statsStatusColors[status] }));

  return (
    <section className="pageScreen utilityPage statsScreen statsPage">
      <PageHeading title="통계" />
      <StatsSummaryCards library={library} />
      <StatsActivityHeatmap preferences={preferences} />

      <Suspense fallback={<div className="statsChartsLoading"><LoadingSpinner label="통계 차트 불러오는 중" /></div>}>
        <StatsCharts
          mediaRatio={mediaRatio}
          mediaSeries={mediaSeries}
          mediaStatus={mediaStatus}
          progressRatio={progressRatio}
          scoreDistribution={scoreDistribution}
          statusSeries={statusSeries}
        />
      </Suspense>

      <StatsPanels
        getMediaTypeLabel={getMediaTypeLabel}
        library={library}
        onOpenDetail={onOpenDetail}
        preferences={preferences}
        trackingEntries={trackingEntries}
      />
    </section>
  );
}
