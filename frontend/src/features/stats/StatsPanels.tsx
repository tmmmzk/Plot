import { useId, useMemo, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { OverflowText } from "../../components/ui";
import { getMediaTypeLabel, mediaTypeLabels } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";

const ALL_MEDIA_TYPES = "__all_media_types__";

export type StatsSummaryCardsProps = {
  library: LibraryRecord[];
  locale: UserPreferences["locale"];
  recordedMinutes: number;
};

export type ScoreRankingPanelProps = {
  entries: LibraryRecord[];
};

type RankedLibraryItem = {
  item: LibraryRecord;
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
      {/* Progress times runtime, and some runtimes come from one episode, so this is an estimate. */}
      <SummaryCard label="추정 활동 시간" unit="분" value={Math.round(recordedMinutes).toLocaleString(locale)} />
    </dl>
  );
}

/** A media-type-filterable score ranking. Filtering happens before the ten-item cap. */
export function ScoreRankingPanel({ entries }: ScoreRankingPanelProps) {
  const headingId = useId();
  const filterId = useId();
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
      .filter((row) => mediaType === ALL_MEDIA_TYPES || row.item.classification.effective === mediaType)
      .sort((left, right) => {
        const scoreDifference = (right.score ?? 0) - (left.score ?? 0);
        if (scoreDifference) return scoreDifference;
        const dateDifference = timestamp(right.updated_at) - timestamp(left.updated_at);
        return dateDifference || left.item.title.localeCompare(right.item.title, "ko");
      }),
    [mediaType, scoredItems]
  );
  const ranking = useMemo(() => sortedRanking.slice(0, 10), [sortedRanking]);
  const rankedItems = useMemo(() => addRanks(ranking), [ranking]);
  const allRankedItems = useMemo(() => addRanks(sortedRanking), [sortedRanking]);

  return (
    <section aria-labelledby={headingId} className="statsPanelsPanel">
      <header className="statsPanelsHeader">
        <h2 id={headingId}>최고 평점 작품</h2>
        <label className="statsPanelsFilter" htmlFor={filterId}>
          <span className="srOnly">분야</span>
          <select
            aria-label="분야"
            disabled={!availableMediaTypes.length}
            id={filterId}
            onChange={(event) => setSelectedMediaType(event.target.value)}
            value={mediaType}
          >
            <option value={ALL_MEDIA_TYPES}>전체 분야</option>
            {availableMediaTypes.map((type) => (
              <option key={type} value={type}>{getMediaTypeLabel(type)}</option>
            ))}
          </select>
        </label>
      </header>

      {ranking.length ? (
        <>
          <RankingList items={rankedItems} />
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
        <p className="statsPanelsEmpty">
          {mediaType === ALL_MEDIA_TYPES ? "점수가 등록된 항목이 없어요" : "이 분야에 등록된 점수가 없어요"}
        </p>
      )}

      <DialogPresence>{rankingDialogOpen && (
        <DialogFrame className="statsRankingDialog" onClose={() => setRankingDialogOpen(false)} title="최고 평점 작품">
          <RankingList items={allRankedItems} />
        </DialogFrame>
      )}</DialogPresence>
    </section>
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

function Poster({ item: { item } }: { item: LibraryRecord }) {
  return item.images.poster.url ? (
    <img alt="" className="statsPanelsPoster" loading="lazy" src={item.images.poster.url} />
  ) : (
    <span aria-hidden="true" className="statsPanelsPoster statsPanelsPosterFallback">
      {getMediaTypeLabel(item.classification.effective).slice(0, 2)}
    </span>
  );
}

function RankingList({ items }: { items: RankedLibraryItem[] }) {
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
              <OverflowText as="strong" tooltip={formatTrackingTitle(item)}>{formatTrackingTitle(item)}</OverflowText>
              {item.scope.playthrough > 1 && <span className="posterSeasonBadge">{item.scope.playthrough}회차</span>}
            </div>
            <span>{getMediaTypeLabel(item.item.classification.effective)}</span>
          </div>
          <b aria-label={`${item.score?.toFixed(1)}점`} className="statsPanelsScore">
            {item.score?.toFixed(1)}
          </b>
        </li>
      ))}
    </ol>
  );
}

function addRanks(items: LibraryRecord[]): RankedLibraryItem[] {
  let rank = 0;
  let previousScore: number | null = null;
  return items.map((item, index) => {
    const showRank = index === 0 || item.score !== previousScore;
    if (showRank) rank += 1;
    previousScore = item.score;
    return { item, rank, showRank };
  });
}

function formatTrackingTitle(row: LibraryRecord) {
  const season = row.item.media_type === "tv" ? row.scope.season_number : null;
  return season === null ? row.item.title : `${row.item.title} 시즌 ${season}`;
}

function collectMediaTypes(items: LibraryRecord[]) {
  const configuredOrder = Object.keys(mediaTypeLabels);
  const available: string[] = [...new Set(items.map((row) => row.item.classification.effective).filter(Boolean))];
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
