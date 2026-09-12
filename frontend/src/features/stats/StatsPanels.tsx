import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState, type ReactNode } from "react";

import { getStatsActivity } from "../../api";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import type { LibrarySummary, StatsActivity, UserPreferences } from "../../types";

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

export type StatsDatePreferences = Pick<UserPreferences, "date_format" | "locale">;

export type StatsSummaryCardsProps = {
  library: LibrarySummary[];
};

export type ScoreRankingPanelProps = {
  entries: LibrarySummary[];
  getMediaTypeLabel?: (mediaType: string) => string;
};

export type MonthlyRecordTimelineProps = {
  entries: LibrarySummary[];
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: StatsDatePreferences;
  getMediaTypeLabel?: (mediaType: string) => string;
};

export type StatsPanelsProps = {
  library: LibrarySummary[];
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  trackingEntries?: LibrarySummary[];
  preferences: StatsDatePreferences;
  getMediaTypeLabel?: (mediaType: string) => string;
};

type CalendarParts = {
  day: number;
  month: number;
  year: number;
};

type MonthlyRecord = {
  date: CalendarParts;
  item: LibrarySummary;
  monthKey: string;
  sortValue: number;
};

type MonthlyRecordGroup = {
  key: string;
  label: string;
  records: MonthlyRecord[];
};

type RankedLibraryItem = {
  item: LibrarySummary;
  rank: number;
  showRank: boolean;
};

/** Compact replacements for the three summary cards at the top of the stats page. */
export function StatsSummaryCards({ library }: StatsSummaryCardsProps) {
  const activityQuery = useQuery({ queryKey: ["stats-activity"], queryFn: getStatsActivity });
  const streaks = activityQuery.data ? calculateStreaks(activityQuery.data) : null;
  const completedCount = library.filter((item) => item.status === "completed").length;
  const scores = library.flatMap((item) => item.score === null || !Number.isFinite(item.score) ? [] : [item.score]);
  const averageScore = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;

  return (
    <div aria-label="통계 요약" className="statsPanelsSummary">
      <SummaryCard label="완료" secondaryValue={`/ ${library.length}`} value={String(completedCount)} />
      <SummaryCard label="평균" secondaryValue="/ 10" value={averageScore === null ? "-" : averageScore.toFixed(1)} />
      <SummaryCard
        detail={streaks ? `최장 연속 ${streaks.longest.toLocaleString()}일` : activityQuery.isError ? "활동 기록 없음" : "불러오는 중"}
        label="연속 기록"
        secondaryValue="일"
        value={streaks ? streaks.current.toLocaleString() : "-"}
      />
    </div>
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
              더보기 · {sortedRanking.length - ranking.length}개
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

/** Completed tracking records grouped strictly by their known completion month. */
export function MonthlyRecordTimeline({
  entries,
  onOpenDetail,
  preferences,
  getMediaTypeLabel = defaultMediaTypeLabel
}: MonthlyRecordTimelineProps) {
  const headingId = useId();
  const [selectedMediaType, setSelectedMediaType] = useState(ALL_MEDIA_TYPES);
  const [expanded, setExpanded] = useState(false);
  const completedEntries = useMemo(() => entries.filter(isCompletedTimelineRecord), [entries]);
  const availableMediaTypes = useMemo(() => collectMediaTypes(completedEntries), [completedEntries]);
  const mediaType = availableMediaTypes.includes(selectedMediaType) ? selectedMediaType : ALL_MEDIA_TYPES;
  const groups = useMemo(
    () => buildMonthlyGroups(
      completedEntries.filter((item) => mediaType === ALL_MEDIA_TYPES || (item.library_category || item.media_type) === mediaType),
      preferences
    ),
    [completedEntries, mediaType, preferences]
  );
  return (
    <section aria-labelledby={headingId} className="statsPanelsPanel">
      <PanelHeader headingId={headingId} title="월별 기록">
        <MediaTypeSelect
          getMediaTypeLabel={getMediaTypeLabel}
          mediaTypes={availableMediaTypes}
          onChange={(next) => {
            setSelectedMediaType(next);
            setExpanded(false);
          }}
          value={mediaType}
        />
      </PanelHeader>

      {groups.length ? (
        <div className={`statsCompletedTimeline${expanded ? " isExpanded" : ""}`}>
          {groups.map((group) => (
            <section
              aria-label={`${group.label} 완료 기록 ${group.records.length}개`}
              className="statsCompletedTimelineEvent"
              key={group.key}
            >
              <header className="statsCompletedMonthHeader">
                <h3>{group.label}</h3>
                <span>{group.records.length}개</span>
              </header>
              <ol className="statsCompletedRecordGrid">
                {group.records.map(({ date, item }) => (
                  <li key={item.id}>
                    <button
                      aria-label={`${formatTrackingTitle(item)}${formatPlaythroughSuffix(item, true)} 상세 보기`}
                      className="statsCompletedRecordCard"
                      onClick={() => onOpenDetail(item.id, item)}
                      type="button"
                    >
                      <Poster item={item} />
                      <div className="statsCompletedRecordCopy">
                        <div className="statsCompletedRecordIdentity">
                          <div className="statsCompletedRecordTitle">
                            <strong title={formatTrackingTitle(item)}>
                              {formatTrackingTitle(item)}
                              {" "}
                              <TrackingBadges item={item} tvOnly />
                            </strong>
                          </div>
                          <time dateTime={calendarPartsToIso(date)}>{formatCalendarDate(date, preferences.date_format)}</time>
                        </div>
                        <span
                          aria-label={item.score === null ? "평점 없음" : `평점 ${item.score.toFixed(1)}점`}
                          className={`statsCompletedRecordScore${item.score === null ? " isEmpty" : ""}`}
                        >
                          <span aria-hidden="true">★</span>
                          {item.score === null ? "평점 없음" : <>{item.score.toFixed(1)}<small>/ 10</small></>}
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {groups.length > 6 && (
            <button className="statsTimelineMore" onClick={() => setExpanded((current) => !current)} type="button">
              {expanded ? "최근 기록만 보기" : `지난 기록 더 보기 · ${groups.length - 6}개월`}
            </button>
          )}
        </div>
      ) : (
        <EmptyState>{mediaType === ALL_MEDIA_TYPES ? "완료일이 등록된 완료 기록이 없어요" : "이 분야에는 완료일이 등록된 기록이 없어요"}</EmptyState>
      )}
    </section>
  );
}

/** Convenience wrapper for the two detailed panels; summary cards remain independently placeable above charts. */
export default function StatsPanels({
  library,
  onOpenDetail,
  trackingEntries = library,
  preferences,
  getMediaTypeLabel
}: StatsPanelsProps) {
  return (
    <div className="statsPanelsStack">
      <ScoreRankingPanel entries={trackingEntries} getMediaTypeLabel={getMediaTypeLabel} />
      <MonthlyRecordTimeline
        entries={trackingEntries}
        getMediaTypeLabel={getMediaTypeLabel}
        onOpenDetail={onOpenDetail}
        preferences={preferences}
      />
    </div>
  );
}

function SummaryCard({ detail, label, secondaryValue, value }: { detail?: string; label: string; secondaryValue?: string; value: string }) {
  return (
    <article className="statsPanelsSummaryCard">
      <span>{label}</span>
      <div className="statsPanelsSummaryValue">
        <strong>
          {value}
          {secondaryValue && <small>{secondaryValue}</small>}
        </strong>
        <small aria-hidden={detail ? undefined : true} className="statsPanelsSummaryDetail">
          {detail || "\u00a0"}
        </small>
      </div>
    </article>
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

function formatPlaythroughSuffix(item: LibrarySummary, tvOnly = false) {
  if (tvOnly && item.media_type !== "tv") return "";
  return item.playthrough > 1 ? ` ${item.playthrough}회차` : "";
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

function isCompletedTimelineRecord(item: LibrarySummary) {
  return item.status === "completed" && !item.finished_on_unknown && Boolean(item.finished_on);
}

function buildMonthlyGroups(items: LibrarySummary[], preferences: StatsDatePreferences): MonthlyRecordGroup[] {
  const records = items.flatMap((item): MonthlyRecord[] => {
    const recordDate = getRecordDate(item);
    if (!recordDate) return [];
    const monthKey = `${recordDate.year}-${String(recordDate.month).padStart(2, "0")}`;
    return [{
      date: recordDate,
      item,
      monthKey,
      sortValue: Date.UTC(recordDate.year, recordDate.month - 1, recordDate.day)
    }];
  });
  records.sort((left, right) => right.sortValue - left.sortValue || right.item.id - left.item.id);

  const groups = new Map<string, MonthlyRecord[]>();
  records.forEach((record) => groups.set(record.monthKey, [...(groups.get(record.monthKey) ?? []), record]));
  return [...groups.entries()].map(([key, groupedRecords]) => ({
    key,
    label: formatMonth(groupedRecords[0].date, preferences.locale),
    records: groupedRecords
  }));
}

function getRecordDate(item: LibrarySummary) {
  if (item.status !== "completed" || item.finished_on_unknown || !item.finished_on) return null;
  return parseCalendarParts(item.finished_on);
}

function parseCalendarParts(value: string): CalendarParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const testDate = new Date(Date.UTC(year, month - 1, day));
    if (testDate.getUTCFullYear() === year && testDate.getUTCMonth() === month - 1 && testDate.getUTCDate() === day) {
      return { day, month, year };
    }
    return null;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return { day: date.getDate(), month: date.getMonth() + 1, year: date.getFullYear() };
}

function formatMonth(date: CalendarParts, locale: UserPreferences["locale"]) {
  return new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC", year: "numeric" })
    .format(new Date(Date.UTC(date.year, date.month - 1, 1)));
}

function formatCalendarDate(date: CalendarParts, format: UserPreferences["date_format"]) {
  const year = String(date.year);
  const month = String(date.month).padStart(2, "0");
  const day = String(date.day).padStart(2, "0");
  if (format === "yyyy.mm.dd") return `${year}.${month}.${day}`;
  if (format === "dd/mm/yyyy") return `${day}/${month}/${year}`;
  if (format === "mm/dd/yyyy") return `${month}/${day}/${year}`;
  return `${year}-${month}-${day}`;
}

function calendarPartsToIso(date: CalendarParts) {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

function timestamp(value: string) {
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function calculateStreaks(activity: StatsActivity) {
  const days = [...activity.days].sort((left, right) => left.date.localeCompare(right.date));
  let longest = 0;
  let running = 0;
  days.forEach((day) => {
    running = day.count > 0 ? running + 1 : 0;
    longest = Math.max(longest, running);
  });

  let cursor = days.length - 1;
  if (days[cursor]?.date === activity.end_date && days[cursor]?.count === 0) cursor -= 1;
  let current = 0;
  while (cursor >= 0 && days[cursor].count > 0) {
    current += 1;
    cursor -= 1;
  }
  return { current, longest };
}
