import { useT, type Translate } from "../../i18n";
import { useId, useMemo, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { PosterSeasonBadge } from "../../components/poster/PosterLayout";
import { ActionButton, OverflowText, Select } from "../../components/ui";
import { getTrackingNumber } from "../../lib/librarySelectors";
import { getCategoryLabel, categoryLabels } from "../../lib/mediaDefinitions";
import type { MediaCategory } from "../../types/media";
import type { StatsSummary } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import statsStyles from "./stats.module.css";

const ALL_CATEGORIES = "__all_categories__";

type StatsSummaryCardsProps = {
  locale: UserPreferences["locale"];
  summary: StatsSummary;
};

/** A ranked record: the server's score, and the library row that shows the work. */
type ScoredRecord = {
  record: LibraryRecord;
  score: number;
};

type ScoreRankingPanelProps = {
  entries: ScoredRecord[];
};

type RankedRecord = ScoredRecord & {
  rank: number;
  showRank: boolean;
};

/** Compact completion, score, and time summaries at the top of the stats page. */
export function StatsSummaryCards({ locale, summary }: StatsSummaryCardsProps) {
  return (
    <dl aria-label="통계 요약" className={cx(statsStyles.summary, statsStyles.overviewSummary)}>
      <SummaryCard label="완료한 항목" secondaryValue={`/ ${summary.work_count}`} value={summary.completed_count.toLocaleString(locale)} />
      <SummaryCard label="평균 점수" secondaryValue="/ 10" value={summary.average_score === null ? "-" : summary.average_score.toFixed(1)} />
      {/* Progress times runtime, and some runtimes come from one episode, so this is an estimate. */}
      <SummaryCard label="추정 활동 시간" unit="분" value={Math.round(summary.recorded_minutes).toLocaleString(locale)} />
    </dl>
  );
}

/** The server's score ranking, filterable by media type. Filtering happens before the ten-item cap. */
export function ScoreRankingPanel({ entries }: ScoreRankingPanelProps) {
  const t = useT();
  const headingId = useId();
  const filterId = useId();
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_CATEGORIES);
  const [rankingDialogOpen, setRankingDialogOpen] = useState(false);
  const availableCategories = useMemo(() => collectCategories(t, entries), [t, entries]);
  const category = availableCategories.find((type) => type === selectedCategory) ?? ALL_CATEGORIES;
  const sortedRanking = useMemo(
    () => entries.filter(({ record }) => category === ALL_CATEGORIES || record.item.classification.effective === category),
    [entries, category]
  );
  const ranking = useMemo(() => sortedRanking.slice(0, 10), [sortedRanking]);
  const rankedItems = useMemo(() => addRanks(ranking), [ranking]);
  const allRankedItems = useMemo(() => addRanks(sortedRanking), [sortedRanking]);

  return (
    <section aria-labelledby={headingId} className={statsStyles.panel}>
      <header className={statsStyles.header}>
        <h2 id={headingId}>최고 평점 작품</h2>
        <label className={statsStyles.filter} htmlFor={filterId}>
          <span className="srOnly">분야</span>
          <Select
            aria-label="분야"
            className={statsStyles.filterSelect}
            disabled={!availableCategories.length}
            id={filterId}
            onChange={(event) => setSelectedCategory(event.target.value)}
            value={category}
          >
            <option value={ALL_CATEGORIES}>전체 분야</option>
            {availableCategories.map((type) => (
              <option key={type} value={type}>{getCategoryLabel(t, type)}</option>
            ))}
          </Select>
        </label>
      </header>

      {ranking.length ? (
        <>
          <RankingList items={rankedItems} />
          {sortedRanking.length > ranking.length && (
            <ActionButton
              aria-label={`최고 평점 작품 ${sortedRanking.length}개 보기`}
              className={statsStyles.rankingMore}
              onClick={() => setRankingDialogOpen(true)}
            >
              더보기
            </ActionButton>
          )}
        </>
      ) : (
        <p className={statsStyles.empty}>
          {category === ALL_CATEGORIES ? "점수가 등록된 항목이 없어요" : "이 분야에 등록된 점수가 없어요"}
        </p>
      )}

      <DialogPresence>{rankingDialogOpen && (
        <DialogFrame className={statsStyles.rankingDialog} onClose={() => setRankingDialogOpen(false)} title="최고 평점 작품">
          <RankingList items={allRankedItems} />
        </DialogFrame>
      )}</DialogPresence>
    </section>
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
          <span aria-label={`${rank}위`} className={statsStyles.rank}>
            {showRank ? rank : <span className="srOnly">{rank}위</span>}
          </span>
          <Poster item={record} />
          <div className={statsStyles.rankingCopy}>
            <div className={statsStyles.rankingTitle}>
              <OverflowText as="strong" tooltip={record.item.title}>{record.item.title}</OverflowText>
              {getTrackingNumber(record) > 1 && <PosterSeasonBadge>{getTrackingNumber(record)}회차</PosterSeasonBadge>}
            </div>
            <span>{getCategoryLabel(t, record.item.classification.effective)}</span>
          </div>
          <b aria-label={`${score.toFixed(1)}점`} className={statsStyles.score}>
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

function collectCategories(t: Translate, items: ScoredRecord[]) {
  const configuredOrder = Object.keys(categoryLabels(t));
  const available: MediaCategory[] = [...new Set(items.map(({ record }) => record.item.classification.effective).filter(Boolean))];
  return available.sort((left, right) => {
    const leftIndex = configuredOrder.indexOf(left);
    const rightIndex = configuredOrder.indexOf(right);
    if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
    if (leftIndex >= 0) return -1;
    if (rightIndex >= 0) return 1;
    return left.localeCompare(right, "ko");
  });
}

