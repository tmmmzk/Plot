import { useT, type Translate } from "../../i18n";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getTimeline } from "../../api/activity";
import { LoadError, LoadingSpinner, Notice, OverflowText, PageHeading, PageScreen, PagesEnd } from "../../components/ui";
import { formatMonthDay, formatTime } from "../../lib/format";
import { playthroughLabel } from "../../lib/librarySelectors";
import { episodeSeasonPrefix, getCategoryLabel, seasonNumberLabel } from "../../lib/mediaDefinitions";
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
  // Read a page at a time as the end comes into view. The pages continue from where the last one ended, so an
  // activity added meanwhile shows when they are read again from the top.
  const timelineQuery = useInfiniteQuery({
    queryKey: queryKeys.timeline,
    queryFn: ({ pageParam, signal }) => getTimeline(pageParam, signal),
    initialPageParam: "",
    getNextPageParam: (page) => page.next_cursor ?? undefined
  });
  const months = useMemo(() => {
    const pages = timelineQuery.data?.pages ?? [];
    return buildMonths(t, timelineActivities(pages), pages[0]?.months ?? [], preferences);
  }, [t, preferences, timelineQuery.data]);

  return (
    <PageScreen className={styles.page} utility>
      <PageHeading title={t("timeline.screen.title")} />
      <ActivityHeatmap preferences={preferences} />

      <section aria-labelledby="timeline-records-title" className={styles.recordsPanel}>
        {timelineQuery.isLoading && (
          <div className={styles.loading}><LoadingSpinner label={t("timeline.screen.loading")} /></div>
        )}
        {timelineQuery.isError && months.length === 0 && <LoadError disabled={timelineQuery.isFetching} message={timelineQuery.error.message} onRetry={() => void timelineQuery.refetch()} />}
        {timelineQuery.isSuccess && months.length === 0 && (
          <Notice>{t("timeline.screen.empty")}</Notice>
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
        {months.length > 0 && <PagesEnd inPage loadingLabel={t("timeline.screen.loading")} pages={timelineQuery} />}
      </section>
    </PageScreen>
  );
}

/**
 * The pages' activities in order, each with its work, which a page gives once for the activities it holds. An activity
 * another device moved past the page edge while the pages were read can come twice; it shows once, where it came first,
 * until the pages are read again.
 */
function timelineActivities(pages: Timeline[]): TimelineActivity[] {
  const items = new Map(pages.flatMap((page) => page.items).map((item) => [item.id, item]));
  const seen = new Set<string>();
  return pages.flatMap((page) => page.records).flatMap((record) => {
    const item = items.get(record.item_id);
    if (!item || seen.has(record.id)) return [];
    seen.add(record.id);
    return [{ ...record, item }];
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
  const seasonNumber = first.record.season_number;
  if (numbers.length === 0) return t("timeline.action.episodes", { season: seasonNumber === null ? "" : `${seasonNumberLabel(t, seasonNumber)} ` });
  const season = seasonNumber === null ? "" : episodeSeasonPrefix(t, seasonNumber);
  if (numbers.length === 1) return t("timeline.action.episodeNumber", { season, numbers: numbers[0] });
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
  // The server sends the activity newest first and settles ties by kind and number, so the order is kept as it comes.
  const monthRecords = new Map<string, TimelineActivity[]>();
  records.forEach((record) => {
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
      label: formatMonth(key, preferences.language),
      summary: formatMonthSummary(t, countsByMonth.get(key), preferences.language),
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

function formatMonthSummary(t: Translate, counts: TimelineMonthSummary | undefined, language: UserPreferences["language"]) {
  if (!counts) return "";
  return [
    t("timeline.monthSummary.activities", { count: counts.activity_count.toLocaleString(language) }),
    t("timeline.monthSummary.works", { count: counts.work_count.toLocaleString(language) }),
    counts.episode_count ? t("timeline.monthSummary.episodes", { count: counts.episode_count.toLocaleString(language) }) : null
  ].filter(Boolean).join(", ");
}

function formatMonth(key: string, language: UserPreferences["language"]) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC", year: "numeric" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatDay(key: string, format: UserPreferences["date_format"]) {
  const [, month, day] = key.split("-");
  return formatMonthDay(month, day, format);
}

