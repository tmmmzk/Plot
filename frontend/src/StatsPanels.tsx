import { useId, useMemo, useState, type ReactNode } from "react";

import type { LibraryItem, UserPreferences } from "./types";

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

const statusLabels: Record<string, string> = {
  completed: "완료",
  dropped: "그만둠",
  in_progress: "진행 중",
  paused: "중단",
  planned: "계획됨"
};

const progressUnitLabels: Record<LibraryItem["progress_unit"], string> = {
  chapter: "챕터",
  episode: "에피소드",
  hour: "시간",
  issue: "권",
  item: "개",
  page: "페이지",
  play: "회"
};

export type StatsDatePreferences = Pick<UserPreferences, "date_format" | "locale">;

export type StatsSummaryCardsProps = {
  library: LibraryItem[];
};

export type ScoreRankingPanelProps = {
  library: LibraryItem[];
  getMediaTypeLabel?: (mediaType: string) => string;
};

export type MonthlyRecordTimelineProps = {
  entries: LibraryItem[];
  preferences: StatsDatePreferences;
  getMediaTypeLabel?: (mediaType: string) => string;
};

export type StatsPanelsProps = {
  library: LibraryItem[];
  trackingEntries?: LibraryItem[];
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
  item: LibraryItem;
  monthKey: string;
  sortValue: number;
};

type MonthlyRecordGroup = {
  key: string;
  label: string;
  records: MonthlyRecord[];
};

/** Compact replacements for the three summary cards at the top of the stats page. */
export function StatsSummaryCards({ library }: StatsSummaryCardsProps) {
  const completedCount = library.filter((item) => item.status === "completed").length;
  const scores = library.flatMap((item) => item.score === null || !Number.isFinite(item.score) ? [] : [item.score]);
  const averageScore = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;

  return (
    <div aria-label="통계 요약" className="statsPanelsSummary">
      <SummaryCard label="전체" value={String(library.length)} />
      <SummaryCard label="완료" secondaryValue={`/ ${library.length}`} value={String(completedCount)} />
      <SummaryCard label="평균" secondaryValue="/ 10" value={averageScore === null ? "-" : averageScore.toFixed(1)} />
    </div>
  );
}

/** A media-type-filterable score ranking. Filtering happens before the ten-item cap. */
export function ScoreRankingPanel({ library, getMediaTypeLabel = defaultMediaTypeLabel }: ScoreRankingPanelProps) {
  const headingId = useId();
  const [selectedMediaType, setSelectedMediaType] = useState(ALL_MEDIA_TYPES);
  const scoredItems = useMemo(
    () => library.filter((item) => item.score !== null && Number.isFinite(item.score)),
    [library]
  );
  const availableMediaTypes = useMemo(() => collectMediaTypes(scoredItems), [scoredItems]);
  const mediaType = availableMediaTypes.includes(selectedMediaType) ? selectedMediaType : ALL_MEDIA_TYPES;
  const ranking = useMemo(
    () => scoredItems
      .filter((item) => mediaType === ALL_MEDIA_TYPES || item.media_type === mediaType)
      .sort((left, right) => {
        const scoreDifference = (right.score ?? 0) - (left.score ?? 0);
        if (scoreDifference) return scoreDifference;
        const dateDifference = timestamp(right.updated_at) - timestamp(left.updated_at);
        return dateDifference || left.title.localeCompare(right.title, "ko");
      })
      .slice(0, 10),
    [mediaType, scoredItems]
  );

  return (
    <section aria-labelledby={headingId} className="statsPanelsPanel">
      <PanelHeader headingId={headingId} title="점수 랭킹">
        <MediaTypeSelect
          getMediaTypeLabel={getMediaTypeLabel}
          mediaTypes={availableMediaTypes}
          onChange={setSelectedMediaType}
          value={mediaType}
        />
      </PanelHeader>

      {ranking.length ? (
        <ol className="statsPanelsRankingList">
          {ranking.map((item, index) => (
            <li className="statsPanelsRankingRow" key={item.id}>
              <span aria-hidden="true" className="statsPanelsRank">{index + 1}</span>
              <Poster item={item} />
              <div className="statsPanelsRankingCopy">
                <strong title={item.title}>{item.title}</strong>
                <span>{getMediaTypeLabel(item.media_type)}</span>
              </div>
              <b aria-label={`${item.score?.toFixed(1)}점`} className="statsPanelsScore">
                {item.score?.toFixed(1)}
              </b>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState>{mediaType === ALL_MEDIA_TYPES ? "점수가 등록된 항목이 없어요" : "이 분야에 등록된 점수가 없어요"}</EmptyState>
      )}
    </section>
  );
}

/** One row per tracking record, grouped by its most relevant calendar month. */
export function MonthlyRecordTimeline({
  entries,
  preferences,
  getMediaTypeLabel = defaultMediaTypeLabel
}: MonthlyRecordTimelineProps) {
  const headingId = useId();
  const [selectedMediaType, setSelectedMediaType] = useState(ALL_MEDIA_TYPES);
  const meaningfulEntries = useMemo(() => entries.filter(isTimelineRecord), [entries]);
  const availableMediaTypes = useMemo(() => collectMediaTypes(meaningfulEntries), [meaningfulEntries]);
  const mediaType = availableMediaTypes.includes(selectedMediaType) ? selectedMediaType : ALL_MEDIA_TYPES;
  const groups = useMemo(
    () => buildMonthlyGroups(
      meaningfulEntries.filter((item) => mediaType === ALL_MEDIA_TYPES || item.media_type === mediaType),
      preferences
    ),
    [mediaType, meaningfulEntries, preferences]
  );

  return (
    <section aria-labelledby={headingId} className="statsPanelsPanel">
      <PanelHeader headingId={headingId} title="월별 기록">
        <MediaTypeSelect
          getMediaTypeLabel={getMediaTypeLabel}
          mediaTypes={availableMediaTypes}
          onChange={setSelectedMediaType}
          value={mediaType}
        />
      </PanelHeader>

      {groups.length ? (
        <div className="statsPanelsMonths">
          {groups.map((group) => (
            <section className="statsPanelsMonth" key={group.key}>
              <header className="statsPanelsMonthHeader">
                <h3>{group.label}</h3>
              </header>
              <ol className="statsPanelsTimelineList">
                {group.records.map(({ date, item }) => (
                  <li className="statsPanelsTimelineRow" key={item.id}>
                    <span aria-hidden="true" className="statsPanelsTimelineMarker" data-status={item.status} />
                    <Poster item={item} />
                    <div className="statsPanelsTimelineCopy">
                      <div>
                        <strong title={item.title}>{item.title}</strong>
                        <time dateTime={calendarPartsToIso(date)}>{formatCalendarDate(date, preferences.date_format)}</time>
                      </div>
                      <span>{getRecordSummary(item, getMediaTypeLabel)}</span>
                    </div>
                    {item.score !== null && Number.isFinite(item.score) && (
                      <b aria-label={`${item.score.toFixed(1)}점`} className="statsPanelsTimelineScore">{item.score.toFixed(1)}</b>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState>{mediaType === ALL_MEDIA_TYPES ? "표시할 기록이 없어요" : "이 분야에 표시할 기록이 없어요"}</EmptyState>
      )}
    </section>
  );
}

/** Convenience wrapper for the two detailed panels; summary cards remain independently placeable above charts. */
export default function StatsPanels({
  library,
  trackingEntries = library,
  preferences,
  getMediaTypeLabel
}: StatsPanelsProps) {
  return (
    <div className="statsPanelsStack">
      <ScoreRankingPanel getMediaTypeLabel={getMediaTypeLabel} library={library} />
      <MonthlyRecordTimeline
        entries={trackingEntries}
        getMediaTypeLabel={getMediaTypeLabel}
        preferences={preferences}
      />
    </div>
  );
}

function SummaryCard({ label, secondaryValue, value }: { label: string; secondaryValue?: string; value: string }) {
  return (
    <article className="statsPanelsSummaryCard">
      <span>{label}</span>
      <strong>
        {value}
        {secondaryValue && <small>{secondaryValue}</small>}
      </strong>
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

function Poster({ item }: { item: LibraryItem }) {
  return item.poster_url ? (
    <img alt="" className="statsPanelsPoster" loading="lazy" src={item.poster_url} />
  ) : (
    <span aria-hidden="true" className="statsPanelsPoster statsPanelsPosterFallback">
      {(mediaTypeLabels[item.media_type] ?? item.media_type).slice(0, 2)}
    </span>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="statsPanelsEmpty">{children}</p>;
}

function defaultMediaTypeLabel(mediaType: string) {
  return mediaTypeLabels[mediaType] ?? mediaType;
}

function collectMediaTypes(items: LibraryItem[]) {
  const configuredOrder = Object.keys(mediaTypeLabels);
  const available = [...new Set(items.map((item) => item.media_type).filter(Boolean))];
  return available.sort((left, right) => {
    const leftIndex = configuredOrder.indexOf(left);
    const rightIndex = configuredOrder.indexOf(right);
    if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
    if (leftIndex >= 0) return -1;
    if (rightIndex >= 0) return 1;
    return left.localeCompare(right, "ko");
  });
}

function isTimelineRecord(item: LibraryItem) {
  return item.status !== "planned" || item.progress > 0 || Boolean(item.started_on) || Boolean(item.finished_on);
}

function buildMonthlyGroups(items: LibraryItem[], preferences: StatsDatePreferences): MonthlyRecordGroup[] {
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

function getRecordDate(item: LibraryItem) {
  const candidates = item.status === "completed"
    ? [item.finished_on_unknown ? null : item.finished_on, item.started_on_unknown ? null : item.started_on, item.created_at, item.updated_at]
    : [item.started_on_unknown ? null : item.started_on, item.finished_on_unknown ? null : item.finished_on, item.created_at, item.updated_at];
  for (const candidate of candidates) {
    const parts = candidate ? parseCalendarParts(candidate) : null;
    if (parts) return parts;
  }
  return null;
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

function getRecordSummary(item: LibraryItem, getMediaTypeLabel: (mediaType: string) => string) {
  const details = [getMediaTypeLabel(item.media_type), statusLabels[item.status] ?? item.status];
  if (item.media_type === "game" && item.progress > 0) {
    details.push(`${Number.isInteger(item.progress) ? item.progress.toFixed(0) : item.progress.toFixed(1)} 시간`);
  } else if (item.status !== "completed" && (item.progress > 0 || item.total !== null)) {
    const progress = item.total === null ? String(item.progress) : `${item.progress} / ${item.total}`;
    details.push(`${progress} ${progressUnitLabels[item.progress_unit]}`);
  }
  return details.join(" · ");
}
