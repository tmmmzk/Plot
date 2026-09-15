import { useId, useMemo, useState, type ReactNode } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import type { LibrarySummary, UserPreferences } from "../../types";

const ALL_MEDIA_TYPES = "__all_media_types__";

const mediaTypeLabels: Record<string, string> = {
  movie: "영화",
  tv: "TV",
  anime: "애니메이션",
  manga: "만화",
  game: "게임",
  book: "도서",
  comic: "코믹",
  boardgame: "보드게임"
};

export type StatsSummaryCardsProps = {
  library: LibrarySummary[];
  locale: UserPreferences["locale"];
  recordedMinutes: number;
};

export type ScoreRankingPanelProps = {
  entries: LibrarySummary[];
  getMediaTypeLabel?: (mediaType: string) => string;
};

export type StatsPanelsProps = {
  trackingEntries: LibrarySummary[];
  getMediaTypeLabel?: (mediaType: string) => string;
};

type RankedLibraryItem = {
  item: LibrarySummary;
  rank: number;
  showRank: boolean;
};

/** Compact completion, score, and time summaries at the top of the stats page. */
export function StatsSummaryCards({ library, locale, recordedMinutes }: StatsSummaryCardsProps) {
  const completedCount = library.filter((item) => item.status === "completed").length;
  const scores = library.flatMap((item) => item.score === null || !Number.isFinite(item.score) ? [] : [item.score]);
  const averageScore = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;

  return (
    <dl aria-label="통계 요약" className="statsPanelsSummary statsOverviewSummary">
      <SummaryCard label="완료한 항목" secondaryValue={`/ ${library.length}`} value={completedCount.toLocaleString(locale)} />
      <SummaryCard label="평균 점수" secondaryValue="/ 10" value={averageScore === null ? "-" : averageScore.toFixed(1)} />
      <SummaryCard label="활동 시간" unit="분" value={Math.round(recordedMinutes).toLocaleString(locale)} />
    </dl>
  );
}

/** A media-type-filterable score ranking. Filtering happens before the ten-item cap. */
export function ScoreRankingPanel({ entries, getMediaTypeLabel = defaultMediaTypeLabel }: ScoreRankingPanelProps) {
  const headingId = useId();
  const [selectedMediaType, setSelectedMediaType] = useState(ALL_MEDIA_TYPES);
  const [rankingDialogOpen, setRankingDialogOpen] = useState(false);
  const scoredItems = useMemo(
    () => entries.filter((item) => item.score !== null && Number.isFinite(item.score)),
    [entries]
  );
  const availableMediaTypes = useMemo(() => collectMediaTypes(scoredItems), [scoredItems]);
  const mediaType = availableMediaTypes.includes(selectedMediaType) ? selectedMediaType : ALL_MEDIA_TYPES;
  const sortedRanking = useMemo(
    () => scoredItems
      .filter((item) => mediaType === ALL_MEDIA_TYPES || (item.library_category || item.media_type) === mediaType)
      .sort((left, right) => {
        const scoreDifference = (right.score ?? 0) - (left.score ?? 0);
        if (scoreDifference) return scoreDifference;
        const dateDifference = timestamp(right.updated_at) - timestamp(left.updated_at);
        return dateDifference || left.title.localeCompare(right.title, "ko");
      }),
    [mediaType, scoredItems]
  );
  const ranking = useMemo(() => sortedRanking.slice(0, 10), [sortedRanking]);
  const rankedItems = useMemo(() => addRanks(ranking), [ranking]);
  const allRankedItems = useMemo(() => addRanks(sortedRanking), [sortedRanking]);

  return (
    <section aria-labelledby={headingId} className="statsPanelsPanel">
      <PanelHeader headingId={headingId} title="최고 평점 작품">
        <MediaTypeSelect
          getMediaTypeLabel={getMediaTypeLabel}
          mediaTypes={availableMediaTypes}
          onChange={setSelectedMediaType}
          value={mediaType}
        />
      </PanelHeader>

      {ranking.length ? (
        <>
          <RankingList getMediaTypeLabel={getMediaTypeLabel} items={rankedItems} />
          {sortedRanking.length > ranking.length && (
            <button
              aria-label={`최고 평점 작품 ${sortedRanking.length}개 보기`}
              className="statsRankingMore"
              onClick={() => setRankingDialogOpen(true)}
              type="button"
            >
              더보기
            </button>
          )}
        </>
      ) : (
        <EmptyState>{mediaType === ALL_MEDIA_TYPES ? "점수가 등록된 항목이 없어요" : "이 분야에 등록된 점수가 없어요"}</EmptyState>
      )}

      {rankingDialogOpen && (
        <DialogFrame className="statsRankingDialog" onClose={() => setRankingDialogOpen(false)} title="최고 평점 작품">
          <RankingList getMediaTypeLabel={getMediaTypeLabel} items={allRankedItems} />
        </DialogFrame>
      )}
    </section>
  );
}

/** The detailed ranking panel; summary cards remain independently placeable above charts. */
export default function StatsPanels({
  trackingEntries,
  getMediaTypeLabel
}: StatsPanelsProps) {
  return (
    <div className="statsPanelsStack">
      <ScoreRankingPanel entries={trackingEntries} getMediaTypeLabel={getMediaTypeLabel} />
    </div>
  );
}

function SummaryCard({ label, secondaryValue, unit, value }: { label: string; secondaryValue?: string; unit?: string; value: string }) {
  return (
    <div className="statsPanelsSummaryCard">
      <dt>{label}</dt>
      <dd>
        <strong>{value}</strong>
        {(secondaryValue || unit) && <span>{secondaryValue || unit}</span>}
      </dd>
    </div>
  );
}

function PanelHeader({
  children,
  headingId,
  title
}: {
  children: ReactNode;
  headingId: string;
  title: string;
}) {
  return (
    <header className="statsPanelsHeader">
      <h2 id={headingId}>{title}</h2>
      {children}
    </header>
  );
}

function MediaTypeSelect({
  getMediaTypeLabel,
  mediaTypes,
  onChange,
  value
}: {
  getMediaTypeLabel: (mediaType: string) => string;
  mediaTypes: string[];
  onChange: (mediaType: string) => void;
  value: string;
}) {
  const selectId = useId();
  return (
    <label className="statsPanelsFilter" htmlFor={selectId}>
      <span className="srOnly">분야</span>
      <select aria-label="분야" disabled={!mediaTypes.length} id={selectId} onChange={(event) => onChange(event.target.value)} value={value}>
        <option value={ALL_MEDIA_TYPES}>전체 분야</option>
        {mediaTypes.map((mediaType) => (
          <option key={mediaType} value={mediaType}>{getMediaTypeLabel(mediaType)}</option>
        ))}
      </select>
    </label>
  );
}

function Poster({ item }: { item: LibrarySummary }) {
  return item.poster_url ? (
    <img alt="" className="statsPanelsPoster" loading="lazy" src={item.poster_url} />
  ) : (
    <span aria-hidden="true" className="statsPanelsPoster statsPanelsPosterFallback">
      {(mediaTypeLabels[item.library_category || item.media_type] ?? item.media_type).slice(0, 2)}
    </span>
  );
}

function RankingList({ getMediaTypeLabel, items }: { getMediaTypeLabel: (mediaType: string) => string; items: RankedLibraryItem[] }) {
  return (
    <ol className="statsPanelsRankingList">
      {items.map(({ item, rank, showRank }) => (
        <li className="statsPanelsRankingRow" key={item.id}>
          <span aria-label={`${rank}위`} className="statsPanelsRank">
            {showRank ? rank : <span className="srOnly">{rank}위</span>}
          </span>
          <Poster item={item} />
          <div className="statsPanelsRankingCopy">
            <div className="statsPanelsRankingTitle">
              <strong title={formatTrackingTitle(item)}>{formatTrackingTitle(item)}</strong>
              <TrackingBadges item={item} />
            </div>
            <span>{getMediaTypeLabel(item.library_category || item.media_type)}</span>
          </div>
          <b aria-label={`${item.score?.toFixed(1)}점`} className="statsPanelsScore">
            {item.score?.toFixed(1)}
          </b>
        </li>
      ))}
    </ol>
  );
}

function addRanks(items: LibrarySummary[]): RankedLibraryItem[] {
  let rank = 0;
  let previousScore: number | null = null;
  return items.map((item, index) => {
    const showRank = index === 0 || item.score !== previousScore;
    if (showRank) rank += 1;
    previousScore = item.score;
    return { item, rank, showRank };
  });
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="statsPanelsEmpty">{children}</p>;
}

function defaultMediaTypeLabel(mediaType: string) {
  return mediaTypeLabels[mediaType] ?? mediaType;
}

function formatTrackingTitle(item: LibrarySummary) {
  const season = item.media_type === "tv" ? item.season_number : null;
  return season === null ? item.title : `${item.title} 시즌 ${season}`;
}

function TrackingBadges({ item, tvOnly = false }: { item: LibrarySummary; tvOnly?: boolean }) {
  if (tvOnly && item.media_type !== "tv") return null;
  return item.playthrough > 1 ? <span className="posterSeasonBadge">{item.playthrough}회차</span> : null;
}

function collectMediaTypes(items: LibrarySummary[]) {
  const configuredOrder = Object.keys(mediaTypeLabels);
  const available = [...new Set(items.map((item) => item.library_category || item.media_type).filter(Boolean))];
  return available.sort((left, right) => {
    const leftIndex = configuredOrder.indexOf(left);
    const rightIndex = configuredOrder.indexOf(right);
    if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
    if (leftIndex >= 0) return -1;
    if (rightIndex >= 0) return 1;
    return left.localeCompare(right, "ko");
  });
}

function timestamp(value: string) {
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}
