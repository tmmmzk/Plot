import { useT, type Translate } from "../../i18n";
import { useId, useMemo, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { PosterSeasonBadge } from "../../components/poster/PosterLayout";
import { ActionButton, OverflowText, Select } from "../../components/ui";
import { getTrackingNumber, playthroughLabel } from "../../lib/librarySelectors";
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
        <h2 id={headingId}>{t("stats.ranking.title")}</h2>
        <label className={statsStyles.filter} htmlFor={filterId}>
          <span className="srOnly">{t("stats.ranking.category")}</span>
          <Select
            aria-label={t("stats.ranking.category")}
            className={statsStyles.filterSelect}
            disabled={!availableCategories.length}
            id={filterId}
            onChange={(event) => setSelectedCategory(event.target.value)}
            value={category}
          >
            <option value={ALL_CATEGORIES}>{t("stats.ranking.allCategories")}</option>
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
              aria-label={t("stats.ranking.showAll", { count: sortedRanking.length })}
              className={statsStyles.rankingMore}
              onClick={() => setRankingDialogOpen(true)}
            >{t("stats.ranking.more")}</ActionButton>
          )}
        </>
      ) : (
        <p className={statsStyles.empty}>
          {category === ALL_CATEGORIES ? t("stats.ranking.empty") : t("stats.ranking.emptyCategory")}
        </p>
      )}

      <DialogPresence>{rankingDialogOpen && (
        <DialogFrame className={statsStyles.rankingDialog} onClose={() => setRankingDialogOpen(false)} title={t("stats.ranking.title")}>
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

