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
  const recordedMinutes = trackingEntries.reduce((sum, item) => sum + recordedMinutesForEntry(item), 0);
  const workCount = library.length.toLocaleString(preferences.locale);
  const minutes = Math.round(recordedMinutes).toLocaleString(preferences.locale);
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
      <PageHeading
        title={
          <>
            <span className="statsPageHeadingNumber">{workCount}</span>개의 작품과
            <br />
            <span className="statsPageHeadingNumber">{minutes}</span>분을 함께했어요
          </>
        }
      />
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

function recordedMinutesForEntry(item: LibrarySummary) {
  const progress = Number.isFinite(item.progress) ? Math.max(item.progress, 0) : 0;
  if (item.progress_unit === "hour") return progress * 60;
  if (item.progress_unit === "item" || item.progress_unit === "episode") {
    return progress * Math.max(item.duration_minutes ?? 0, 0);
  }
  return 0;
}
