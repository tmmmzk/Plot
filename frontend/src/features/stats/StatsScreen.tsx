import { lazy, Suspense, useMemo } from "react";

import { type TrackingStatus, getMediaTypeLabel, mediaTypes, statusLabels, statusOrder } from "../../lib/media";
import StatsActivityHeatmap from "./StatsActivityHeatmap";
import StatsPanels, { StatsSummaryCards } from "./StatsPanels";
import type { LibrarySummary, UserPreferences } from "../../types";
import { LoadingSpinner, PageHeading } from "../../components/ui";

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
  planned: "var(--warning-text)",
  in_progress: "var(--status-progress-fill)",
  completed: "var(--success-text)",
  paused: "var(--status-paused-text)",
  dropped: "var(--danger-text)"
};

const mediaSeries = mediaTypes.map((type) => ({ key: type.value, label: type.label, color: statsMediaColors[type.value] }));
const statusSeries = statusOrder.map((status) => ({ key: status, label: statusLabels[status], color: statsStatusColors[status] }));

export function StatsScreen({ library, onOpenDetail, preferences, trackingEntries }: { library: LibrarySummary[]; onOpenDetail: (entryId: number, entry?: LibrarySummary) => void; preferences: UserPreferences; trackingEntries: LibrarySummary[] }) {
  const recordedMinutes = useMemo(() => trackingEntries.reduce((sum, item) => sum + recordedMinutesForEntry(item), 0), [trackingEntries]);
  const workCount = library.length.toLocaleString(preferences.locale);
  const minutes = Math.round(recordedMinutes).toLocaleString(preferences.locale);
  const { mediaRatio, progressRatio, mediaStatus, scoreDistribution } = useMemo(() => {
    const mediaCounts = new Map<string, number>();
    const statusCounts = new Map<string, number>();
    const mediaStatusCounts = new Map<string, number>();
    const scoreCounts = new Map<string, number>();
    const increment = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const item of library) {
      increment(mediaCounts, item.media_type);
      increment(statusCounts, item.status);
      increment(mediaStatusCounts, `${item.media_type}:${item.status}`);
      if (item.score !== null) increment(scoreCounts, `${item.media_type}:${Math.round(item.score)}`);
    }
    return {
      mediaRatio: mediaTypes
        .map((type) => ({ key: type.value, name: type.label, value: mediaCounts.get(type.value) ?? 0 }))
        .filter((entry) => entry.value > 0),
      progressRatio: statusOrder
        .map((status) => ({ key: status, name: statusLabels[status], value: statusCounts.get(status) ?? 0 }))
        .filter((entry) => entry.value > 0),
      mediaStatus: mediaTypes.map((type) => ({
        name: type.label,
        ...Object.fromEntries(statusOrder.map((status) => [status, mediaStatusCounts.get(`${type.value}:${status}`) ?? 0]))
      })),
      scoreDistribution: Array.from({ length: 11 }, (_, score) => ({
        score: String(score),
        ...Object.fromEntries(mediaTypes.map((type) => [type.value, scoreCounts.get(`${type.value}:${score}`) ?? 0]))
      }))
    };
  }, [library]);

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
