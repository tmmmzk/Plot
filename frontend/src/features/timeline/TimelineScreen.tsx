import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getTimeline } from "../../api/activity";
import { LoadingSpinner, Notice, OverflowText, PageHeading } from "../../components/ui";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { Timeline, TimelineItem, TimelineRecord } from "../../types/activity";
import type { UserPreferences } from "../../types/preferences";
import { activityEventText } from "../tracking/activityText";
import ActivityHeatmap from "./ActivityHeatmap";

// An activity with the work it belongs to, which the response gives once for all of its activities.
type TimelineActivity = TimelineRecord & { item: TimelineItem };

type OpenWork = (item: TimelineItem, seasonNumber: number | null) => void;

type TimelineActionGroup = {
  key: string;
  records: TimelineActivity[];
};

type TimelineDay = {
  key: string;
  label: string;
  groups: TimelineActionGroup[];
};

type TimelineMonth = {
  key: string;
  label: string;
  summary: string;
  days: TimelineDay[];
};

export function TimelineScreen({
  onOpenWork,
  preferences
}: {
  onOpenWork: OpenWork;
  preferences: UserPreferences;
}) {
  const timelineQuery = useQuery({
    queryKey: queryKeys.timeline,
    queryFn: ({ signal }) => getTimeline(signal)
  });
  const months = useMemo(
    () => buildMonths(timelineActivities(timelineQuery.data), preferences),
    [preferences, timelineQuery.data]
  );

  return (
    <section className="pageScreen utilityPage timelinePage">
      <PageHeading title="타임라인" />
      <ActivityHeatmap preferences={preferences} />

      <section aria-labelledby="timeline-records-title" className="timelineRecordsPanel">
        {timelineQuery.isLoading && (
          <div className="timelineLoading"><LoadingSpinner label="활동 히스토리 불러오는 중" /></div>
        )}
        {timelineQuery.error && <Notice state="error">{timelineQuery.error.message}</Notice>}
        {!timelineQuery.isLoading && !timelineQuery.error && months.length === 0 && (
          <p className="timelineRecordsEmpty">아직 날짜가 있는 활동이 없어요</p>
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
                      </header>
                      <div className="timelineDayRecords">
                        {day.groups.map((group) => (
                          <TimelineAction
                            group={group}
                            key={group.key}
                            onOpenWork={onOpenWork}
                            preferences={preferences}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}

function timelineActivities(timeline: Timeline | undefined): TimelineActivity[] {
  if (!timeline) return [];
  const items = new Map(timeline.items.map((item) => [item.id, item]));
  return timeline.records.flatMap((record) => {
    const item = items.get(record.item_id);
    return item ? [{ ...record, item }] : [];
  });
}

function TimelineAction({
  group,
  onOpenWork,
  preferences
}: {
  group: TimelineActionGroup;
  onOpenWork: OpenWork;
  preferences: UserPreferences;
}) {
  const first = group.records[0];
  const action = timelineActionText(group.records);
  const details = timelineActionDetails(group.records, preferences);

  return (
    <button
      aria-label={`${first.item.title}, ${action}, 상세 보기`}
      className="timelineAction"
      onClick={() => onOpenWork(first.item, first.record.season_number)}
      type="button"
    >
      <TimelinePoster record={first} />
      <span className="timelineActionCopy">
        <strong>{action}</strong>
        <OverflowText className="timelineActionTitle" focusParent tooltip={first.item.title}>{first.item.title}</OverflowText>
        {details && <OverflowText className="timelineActionMeta" tooltip={details}>{details}</OverflowText>}
      </span>
    </button>
  );
}

function timelineActionText(records: TimelineActivity[]) {
  const first = records[0];
  if (first.kind === "episode") return episodeActionText(records);
  if (first.kind === "completed") {
    return first.record.season_number === null ? "작품을 완료했어요" : `시즌 ${first.record.season_number}을 완료했어요`;
  }
  return activityEventText(first, first.item);
}

function episodeActionText(records: TimelineActivity[]) {
  const first = records[0];
  const numbers = [...new Set(records
    .map((record) => record.episode?.number)
    .filter((number): number is number => number !== undefined))]
    .sort((left, right) => left - right);
  const season = first.record.season_number === null ? "" : `시즌 ${first.record.season_number} `;
  if (numbers.length === 0) return `${season}에피소드를 봤어요`;
  if (numbers.length === 1) return `${season}${numbers[0]}화를 봤어요`;
  const consecutive = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (consecutive) return `${season}${numbers[0]}화부터 ${numbers[numbers.length - 1]}화까지 봤어요`;
  return `${season}${numbers.join(", ")}화를 봤어요`;
}

function timelineActionDetails(records: TimelineActivity[], preferences: UserPreferences) {
  const first = records[0];
  return [
    records.length === 1 && first.episode?.title ? first.episode.title : null,
    first.record.playthrough > 1 ? `${first.record.playthrough}회차` : null,
    first.occurred_at ? formatTime(first.occurred_at, preferences) : null
  ].filter(Boolean).join(" · ");
}

function TimelinePoster({ record }: { record: TimelineActivity }) {
  // A season's activity shows the season's poster where it has one.
  const posterUrl = record.record.season?.poster_url || record.item.images.poster.url;
  if (posterUrl) {
    return <img alt="" className="timelinePoster" loading="lazy" src={posterUrl} />;
  }
  return (
    <span aria-hidden="true" className="timelinePoster timelinePosterFallback">
      {getMediaTypeLabel(record.item.classification.effective).slice(0, 2)}
    </span>
  );
}

function buildMonths(records: TimelineActivity[], preferences: UserPreferences): TimelineMonth[] {
  const sorted = [...records].sort((left, right) => (
    right.occurred_on.localeCompare(left.occurred_on)
    || (right.occurred_at ?? "").localeCompare(left.occurred_at ?? "")
    || right.id.localeCompare(left.id)
  ));
  const monthRecords = new Map<string, TimelineActivity[]>();
  sorted.forEach((record) => {
    const key = record.occurred_on.slice(0, 7);
    const current = monthRecords.get(key);
    if (current) current.push(record);
    else monthRecords.set(key, [record]);
  });

  return [...monthRecords.entries()].map(([key, groupedRecords]) => {
    const dayRecords = new Map<string, TimelineActivity[]>();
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
        groups: groupDayRecords(recordsForDay)
      }))
    };
  });
}

function groupDayRecords(records: TimelineActivity[]) {
  const groups = new Map<string, TimelineActivity[]>();
  records.forEach((record) => {
    const key = record.activity_key;
    const current = groups.get(key);
    if (current) current.push(record);
    else groups.set(key, [record]);
  });
  return [...groups.entries()].map(([key, groupedRecords]) => ({ key, records: groupedRecords }));
}

function formatMonthSummary(records: TimelineActivity[], locale: UserPreferences["locale"]) {
  const actionCount = new Set(records.map((record) => record.activity_key)).size;
  const episodeCount = records.filter((record) => record.kind === "episode").length;
  const workCount = new Set(records.map((record) => record.item_id)).size;
  return [
    `활동 ${actionCount.toLocaleString(locale)}건`,
    `작품 ${workCount.toLocaleString(locale)}개`,
    episodeCount ? `에피소드 ${episodeCount.toLocaleString(locale)}편` : null
  ].filter(Boolean).join(" · ");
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

function formatTime(value: string, preferences: UserPreferences) {
  return new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23",
    minute: "2-digit"
  }).format(new Date(value));
}
