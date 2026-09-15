import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { getTimeline } from "../../api";
import { LoadingSpinner, Notice, PageHeading } from "../../components/ui";
import { getMediaTypeLabel, mediaTypes } from "../../lib/media";
import type { TimelineRecord, UserPreferences } from "../../types";
import { activityEventText } from "../tracking/activityText";
import ActivityHeatmap from "./ActivityHeatmap";

const ALL_MEDIA_TYPES = "__all_media_types__";
type TimelineActionGroup = {
  key: string;
  records: TimelineRecord[];
};

type TimelineDay = {
  key: string;
  label: string;
  weekday: string;
  groups: TimelineActionGroup[];
};

type TimelineMonth = {
  key: string;
  label: string;
  summary: string;
  days: TimelineDay[];
};

export function TimelineScreen({
  onOpenDetail,
  preferences
}: {
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const timelineQuery = useInfiniteQuery({
    queryKey: ["timeline"],
    queryFn: ({ pageParam, signal }) => getTimeline(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined
  });
  const [selectedMediaType, setSelectedMediaType] = useState(ALL_MEDIA_TYPES);
  const records = useMemo(
    () => timelineQuery.data?.pages.flatMap((page) => page.records) ?? [],
    [timelineQuery.data]
  );
  const availableMediaTypes = useMemo(() => collectMediaTypes(records), [records]);
  const mediaType = availableMediaTypes.includes(selectedMediaType) ? selectedMediaType : ALL_MEDIA_TYPES;
  const months = useMemo(
    () => buildMonths(
      records.filter((record) => mediaType === ALL_MEDIA_TYPES || record.library_category === mediaType),
      preferences
    ),
    [mediaType, preferences, records]
  );

  return (
    <section className="pageScreen utilityPage timelinePage">
      <PageHeading title="타임라인" />
      <ActivityHeatmap preferences={preferences} />

      <section aria-labelledby="timeline-records-title" className="statsPanelsPanel timelineRecordsPanel">
        <header className="statsPanelsHeader">
          <h2 id="timeline-records-title">활동 히스토리</h2>
          <label className="statsPanelsFilter">
            <span className="srOnly">분야</span>
            <select
              aria-label="분야"
              disabled={!availableMediaTypes.length}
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

        {timelineQuery.isLoading && (
          <div className="timelineLoading"><LoadingSpinner label="활동 히스토리 불러오는 중" /></div>
        )}
        {timelineQuery.error && <Notice state="error">{timelineQuery.error.message}</Notice>}
        {!timelineQuery.isLoading && !timelineQuery.error && months.length === 0 && (
          <p className="statsPanelsEmpty">
            {mediaType === ALL_MEDIA_TYPES
              ? "아직 날짜가 있는 활동이 없어요"
              : "이 분야에는 날짜가 있는 활동이 없어요"}
          </p>
        )}
        {months.length > 0 && (
          <div className="timelineMonths">
            {months.map((month) => (
              <section aria-label={`${month.label} 활동`} className="timelineMonth" key={month.key}>
                <header className="timelineMonthHeader">
                  <h3>{month.label}</h3>
                  <span>{month.summary}</span>
                </header>
                <div className="timelineDays">
                  {month.days.map((day) => (
                    <section className="timelineDay" key={day.key}>
                      <header className="timelineDayHeader">
                        <time dateTime={day.key}>{day.label}</time>
                        <span>{day.weekday}</span>
                      </header>
                      <div className="timelineDayRecords">
                        {day.groups.map((group) => (
                          <TimelineAction
                            group={group}
                            key={group.key}
                            onOpenDetail={onOpenDetail}
                            preferences={preferences}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </section>
            ))}
            {timelineQuery.hasNextPage && (
              <button
                className="timelineMoreButton"
                disabled={timelineQuery.isFetchingNextPage}
                onClick={() => void timelineQuery.fetchNextPage()}
                type="button"
              >
                {timelineQuery.isFetchingNextPage ? "지난 기록 불러오는 중" : "지난 기록 더 보기"}
              </button>
            )}
          </div>
        )}
      </section>
    </section>
  );
}

function TimelineAction({
  group,
  onOpenDetail,
  preferences
}: {
  group: TimelineActionGroup;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const first = group.records[0];
  const action = timelineActionText(group.records);
  const details = timelineActionDetails(group.records, preferences);

  return (
    <button
      aria-label={`${first.title}, ${action}, 상세 보기`}
      className="timelineAction"
      onClick={() => onOpenDetail(first.entry_id)}
      type="button"
    >
      <TimelinePoster record={first} />
      <span className="timelineActionCopy">
        <strong>{action}</strong>
        <span className="timelineActionTitle">{first.title}</span>
        <span className="timelineActionMeta">{details}</span>
      </span>
    </button>
  );
}

function timelineActionText(records: TimelineRecord[]) {
  const first = records[0];
  if (first.kind === "episode") return episodeActionText(records);
  if (first.kind === "completed") {
    return first.season_number === null ? "작품을 완료했어요" : `시즌 ${first.season_number}을 완료했어요`;
  }
  return activityEventText(first, first);
}

function episodeActionText(records: TimelineRecord[]) {
  const first = records[0];
  const numbers = [...new Set(records
    .map((record) => record.episode_number)
    .filter((number): number is number => number !== null))]
    .sort((left, right) => left - right);
  const season = first.season_number === null ? "" : `시즌 ${first.season_number} `;
  if (numbers.length === 0) return `${season}에피소드를 봤어요`;
  if (numbers.length === 1) return `${season}${numbers[0]}화를 봤어요`;
  const consecutive = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (consecutive) return `${season}${numbers[0]}화부터 ${numbers[numbers.length - 1]}화까지 봤어요`;
  return `${season}${numbers.join(", ")}화를 봤어요`;
}

function timelineActionDetails(records: TimelineRecord[], preferences: UserPreferences) {
  const first = records[0];
  return [
    records.length === 1 && first.episode_title ? first.episode_title : null,
    first.playthrough > 1 ? `${first.playthrough}회차` : null,
    first.occurred_at ? formatTime(first.occurred_at, preferences) : "날짜만 기록됨"
  ].filter(Boolean).join(" · ");
}

function TimelinePoster({ record }: { record: TimelineRecord }) {
  if (record.poster_url) {
    return <img alt="" className="timelinePoster" loading="lazy" src={record.poster_url} />;
  }
  return (
    <span aria-hidden="true" className="timelinePoster timelinePosterFallback">
      {getMediaTypeLabel(record.library_category).slice(0, 2)}
    </span>
  );
}

function buildMonths(records: TimelineRecord[], preferences: UserPreferences): TimelineMonth[] {
  const sorted = [...records].sort((left, right) => (
    right.occurred_on.localeCompare(left.occurred_on)
    || (right.occurred_at ?? "").localeCompare(left.occurred_at ?? "")
    || right.id.localeCompare(left.id)
  ));
  const monthRecords = new Map<string, TimelineRecord[]>();
  sorted.forEach((record) => {
    const key = record.occurred_on.slice(0, 7);
    const current = monthRecords.get(key);
    if (current) current.push(record);
    else monthRecords.set(key, [record]);
  });

  return [...monthRecords.entries()].map(([key, groupedRecords]) => {
    const dayRecords = new Map<string, TimelineRecord[]>();
    groupedRecords.forEach((record) => {
      const current = dayRecords.get(record.occurred_on);
      if (current) current.push(record);
      else dayRecords.set(record.occurred_on, [record]);
    });
    return {
      key,
      label: formatMonth(key, preferences.locale),
      summary: formatMonthSummary(groupedRecords, preferences.locale),
      days: [...dayRecords.entries()].map(([dayKey, recordsForDay]) => ({
        key: dayKey,
        label: formatDay(dayKey, preferences.date_format),
        weekday: formatWeekday(dayKey, preferences.locale),
        groups: groupDayRecords(recordsForDay)
      }))
    };
  });
}

function groupDayRecords(records: TimelineRecord[]) {
  const groups = new Map<string, TimelineRecord[]>();
  records.forEach((record) => {
    const key = timelineActionKey(record);
    const current = groups.get(key);
    if (current) current.push(record);
    else groups.set(key, [record]);
  });
  return [...groups.entries()].map(([key, groupedRecords]) => ({ key, records: groupedRecords }));
}

function timelineActionKey(record: TimelineRecord) {
  return record.activity_key;
}

function formatMonthSummary(records: TimelineRecord[], locale: UserPreferences["locale"]) {
  const actionCount = new Set(records.map(timelineActionKey)).size;
  const episodeCount = records.filter((record) => record.kind === "episode").length;
  const workCount = new Set(records.map((record) => record.media_id)).size;
  return [
    `활동 ${actionCount.toLocaleString(locale)}건`,
    `작품 ${workCount.toLocaleString(locale)}개`,
    episodeCount ? `에피소드 ${episodeCount.toLocaleString(locale)}편` : null
  ].filter(Boolean).join(" · ");
}

function collectMediaTypes(records: TimelineRecord[]) {
  const available = new Set(records.map((record) => record.library_category).filter(Boolean));
  const configured = mediaTypes.map((type) => type.value).filter((type) => available.has(type));
  const configuredSet = new Set<string>(configured);
  const extras = [...available].filter((type) => !configuredSet.has(type)).sort((left, right) => left.localeCompare(right, "ko"));
  return [...configured, ...extras];
}

function formatMonth(key: string, locale: UserPreferences["locale"]) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC", year: "numeric" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatDay(key: string, format: UserPreferences["date_format"]) {
  const [, month, day] = key.split("-");
  if (format === "yyyy.mm.dd") return `${month}.${day}`;
  if (format === "dd/mm/yyyy") return `${day}/${month}`;
  if (format === "mm/dd/yyyy") return `${month}/${day}`;
  return `${month}-${day}`;
}

function formatWeekday(key: string, locale: UserPreferences["locale"]) {
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short" })
    .format(new Date(`${key}T00:00:00Z`));
}

function formatTime(value: string, preferences: UserPreferences) {
  return new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23",
    minute: "2-digit"
  }).format(new Date(value));
}
