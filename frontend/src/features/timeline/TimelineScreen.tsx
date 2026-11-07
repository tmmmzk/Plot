import { useT, type Translate } from "../../i18n";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getTimeline } from "../../api/activity";
import { LoadingSpinner, Notice, OverflowText, PageHeading, PageScreen } from "../../components/ui";
import { formatMonthDay } from "../../lib/format";
import { playthroughLabel } from "../../lib/librarySelectors";
import { getCategoryLabel, seasonNumberLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { Timeline, TimelineItem, TimelineMonthSummary, TimelineRecord } from "../../types/activity";
import type { UserPreferences } from "../../types/preferences";
import { activityEventText } from "../tracking/activityText";
import ActivityHeatmap from "./ActivityHeatmap";
import { cx } from "../../lib/cx";
import styles from "./timeline.module.css";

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
  const t = useT();
  const timelineQuery = useQuery({
    queryKey: queryKeys.timeline,
    queryFn: ({ signal }) => getTimeline(signal)
  });
  const months = useMemo(
    () => buildMonths(t, timelineActivities(timelineQuery.data), timelineQuery.data?.months ?? [], preferences),
    [t, preferences, timelineQuery.data]
  );

  return (
    <PageScreen className={styles.page} utility>
      <PageHeading title={t("timeline.screen.title")} />
      <ActivityHeatmap preferences={preferences} />

      <section aria-labelledby="timeline-records-title" className={styles.recordsPanel}>
        {timelineQuery.isLoading && (
          <div className={styles.loading}><LoadingSpinner label={t("timeline.screen.loading")} /></div>
        )}
        {timelineQuery.error && <Notice state="error">{timelineQuery.error.message}</Notice>}
        {!timelineQuery.isLoading && !timelineQuery.error && months.length === 0 && (
          <p className={styles.recordsEmpty}>{t("timeline.screen.empty")}</p>
        )}
        {months.length > 0 && (
          <div className={styles.months}>
            {months.map((month) => (
              <section aria-label={t("timeline.screen.monthLabel", { label: month.label })} className={styles.month} key={month.key}>
                <header className={styles.monthHeader}>
                  <h3>{month.label}</h3>
                  <span>{month.summary}</span>
                </header>
                <div className={styles.days}>
                  {month.days.map((day) => (
                    <section className={styles.day} key={day.key}>
                      <header className={styles.dayHeader}>
                        <time dateTime={day.key}>{day.label}</time>
                      </header>
                      <div className={styles.dayRecords}>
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
    </PageScreen>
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
  const t = useT();
  const first = group.records[0];
  const action = timelineActionText(t, group.records);
  const details = timelineActionDetails(t, group.records, preferences);

  return (
    <button
      aria-label={t("timeline.action.openDetail", { title: first.item.title, action })}
      className={styles.action}
      onClick={() => onOpenWork(first.item, first.record.season_number)}
      type="button"
    >
      <TimelinePoster record={first} />
      <span className={styles.actionCopy}>
        <strong>{action}</strong>
        <OverflowText className={styles.actionTitle} focusParent tooltip={first.item.title}>{first.item.title}</OverflowText>
        {details && <OverflowText className={styles.actionMeta} tooltip={details}>{details}</OverflowText>}
      </span>
    </button>
  );
}

function timelineActionText(t: Translate, records: TimelineActivity[]) {
  const first = records[0];
  if (first.kind === "episode") return episodeActionText(t, records);
  if (first.kind === "completed") {
    return first.record.season_number === null ? t("timeline.action.completedWork") : t("timeline.action.completedSeason", { name: seasonNumberLabel(t, first.record.season_number) });
  }
  return activityEventText(t, first, first.item);
}

function episodeActionText(t: Translate, records: TimelineActivity[]) {
  const first = records[0];
  const numbers = [...new Set(records
    .map((record) => record.episode?.number)
    .filter((number): number is number => number !== undefined))]
    .sort((left, right) => left - right);
  const season = first.record.season_number === null ? "" : `${seasonNumberLabel(t, first.record.season_number)} `;
  if (numbers.length === 0) return t("timeline.action.episodes", { season });
  if (numbers.length === 1) return t("timeline.action.episodeNumbers", { season, numbers: numbers[0] });
  const consecutive = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (consecutive) return t("timeline.action.episodeRange", { season, first: numbers[0], last: numbers[numbers.length - 1] });
  return t("timeline.action.episodeNumbers", { season, numbers: numbers.join(", ") });
}

function timelineActionDetails(t: Translate, records: TimelineActivity[], preferences: UserPreferences) {
  const first = records[0];
  return [
    records.length === 1 && first.episode?.title ? first.episode.title : null,
    first.record.playthrough > 1 ? playthroughLabel(t, first.item.media_type, first.record.playthrough) : null,
    first.occurred_at ? formatTime(first.occurred_at, preferences) : null
  ].filter(Boolean).join(" · ");
}

function TimelinePoster({ record }: { record: TimelineActivity }) {
  const t = useT();
  // A season's activity shows the season's poster where it has one.
  const posterUrl = record.record.season?.poster_url || record.item.images.poster.url;
  if (posterUrl) {
    return <img alt="" className={styles.poster} loading="lazy" src={posterUrl} />;
  }
  return (
    <span aria-hidden="true" className={cx(styles.poster, styles.posterFallback)}>
      {getCategoryLabel(t, record.item.classification.effective).slice(0, 2)}
    </span>
  );
}

function buildMonths(t: Translate, records: TimelineActivity[], counts: TimelineMonthSummary[], preferences: UserPreferences): TimelineMonth[] {
  const countsByMonth = new Map(counts.map((month) => [month.month, month]));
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
      summary: formatMonthSummary(t, countsByMonth.get(key), preferences.locale),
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

function formatMonthSummary(t: Translate, counts: TimelineMonthSummary | undefined, locale: UserPreferences["locale"]) {
  if (!counts) return "";
  return [
    t("timeline.monthSummary.activities", { count: counts.activity_count.toLocaleString(locale) }),
    t("timeline.monthSummary.works", { count: counts.work_count.toLocaleString(locale) }),
    counts.episode_count ? t("timeline.monthSummary.episodes", { count: counts.episode_count.toLocaleString(locale) }) : null
  ].filter(Boolean).join(" · ");
}

function formatMonth(key: string, locale: UserPreferences["locale"]) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC", year: "numeric" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatDay(key: string, format: UserPreferences["date_format"]) {
  const [, month, day] = key.split("-");
  return formatMonthDay(month, day, format);
}

function formatTime(value: string, preferences: UserPreferences) {
  return new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23",
    minute: "2-digit"
  }).format(new Date(value));
}
