import { useT } from "../../i18n";
import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useEffect, useMemo, useRef } from "react";

import { getStatsActivity } from "../../api/activity";
import type { StatsActivity } from "../../types/activity";
import type { UserPreferences } from "../../types/preferences";
import { LoadError, LoadingSpinner } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";
import { cx } from "../../lib/cx";
import styles from "./timeline.module.css";

const DAY_MILLISECONDS = 86_400_000;
const VISIBLE_WEEKS = 53;
const weekStartDays: Record<UserPreferences["week_starts_on"], number> = {
  sunday: 0,
  monday: 1,
  saturday: 6
};

type ActivityCell = {
  count: number;
  date: Date;
  dateKey: string;
  visible: boolean;
};

export default function ActivityHeatmap({ preferences }: { preferences: UserPreferences }) {
  const t = useT();
  const activityQuery = useQuery({ queryKey: queryKeys.stats.activity, queryFn: getStatsActivity });

  return (
    <section aria-label={t("timeline.heatmap.title")} className={styles.activitySection}>
      {activityQuery.data && <ActivitySummary activity={activityQuery.data} preferences={preferences} />}
      <div className={styles.activityGraphPanel}>
        <header className={styles.activityGraphHeader}>
          <h2>{t("timeline.heatmap.title")}</h2>
          {activityQuery.data && (
            <span>{t("timeline.heatmap.activeDays", { days: activityQuery.data.active_days.toLocaleString(preferences.language) })}</span>
          )}
        </header>
        {activityQuery.isLoading && (
          <div className={styles.activityLoading}><LoadingSpinner label={t("timeline.heatmap.loading")} /></div>
        )}
        {activityQuery.error && <LoadError disabled={activityQuery.isFetching} message={activityQuery.error.message} onRetry={() => void activityQuery.refetch()} />}
        {activityQuery.data && (
          <ActivityGraph
            activity={activityQuery.data}
            label={t("timeline.heatmap.graphLabel", { count: activityQuery.data.total_count })}
            language={preferences.language}
            weekStartsOn={preferences.week_starts_on}
          />
        )}
      </div>
    </section>
  );
}

function ActivitySummary({ activity, preferences }: { activity: StatsActivity; preferences: UserPreferences }) {
  const t = useT();
  return (
    <dl aria-label={t("timeline.summary.label")} className={styles.activityMetrics}>
      <ActivityMetric
        label={t("timeline.summary.streak")}
        unit={t("lists.rules.dayUnit")}
        value={activity.current_streak.toLocaleString(preferences.language)}
      />
      <ActivityMetric
        label={t("timeline.summary.weekday")}
        value={activity.most_active_weekday === null ? "-" : formatWeekdayName(activity.most_active_weekday, preferences.language)}
      />
      <ActivityMetric
        label={t("timeline.summary.recentActivity")}
        unit={t("timeline.units.activity")}
        value={activity.total_count.toLocaleString(preferences.language)}
      />
    </dl>
  );
}

function ActivityMetric({ label, unit, value }: { label: string; unit?: string; value: string }) {
  return (
    <div className={styles.activityMetric}>
      <dt>{label}</dt>
      <dd><strong>{value}</strong>{unit && <span>{unit}</span>}</dd>
    </div>
  );
}

/** The days a graph shows, and how much happened on each. */
type ActivityDays = Pick<StatsActivity, "days" | "end_date" | "max_count" | "start_date" | "total_count">;

/**
 * A heatmap of the weeks up to `end_date`; days outside the range are dimmed. It shows the last 53 weeks, or with
 * `wholeRange` every week from `start_date`, as a year looked back on may span 54.
 */
export function ActivityGraph({
  activity,
  label,
  language,
  weekStartsOn,
  wholeRange = false
}: {
  activity: ActivityDays;
  label: string;
  language: UserPreferences["language"];
  weekStartsOn: UserPreferences["week_starts_on"];
  wholeRange?: boolean;
}) {
  const t = useT();
  const weeks = useMemo(
    () => buildWeeks(activity, weekStartsOn, wholeRange ? weeksCovering(activity.start_date, activity.end_date, weekStartsOn) : VISIBLE_WEEKS),
    [activity, weekStartsOn, wholeRange]
  );
  const scrollerRef = useRef<HTMLDivElement>(null);
  const monthLabels = buildMonthLabels(weeks, language);
  const weekdayLabels = buildWeekdayLabels(weekStartsOn, language);
  const dateFormatter = new Intl.DateTimeFormat(language, {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC"
  });
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  }, [activity.end_date, weekStartsOn]);

  return (
    <>
      <div className={styles.activityScroller} ref={scrollerRef}>
        <div
          aria-label={label}
          className={styles.activityGraph}
          data-activity-graph=""
          role="img"
          style={{ "--activity-weeks": weeks.length } as CSSProperties}
        >
          <div aria-hidden="true" className={styles.activityMonths}>
            {monthLabels.map((label, index) => <span key={index}>{label}</span>)}
          </div>
          <div aria-hidden="true" className={styles.activityWeekdays}>
            {weekdayLabels.map((label, index) => <span key={index}>{label}</span>)}
          </div>
          <div aria-hidden="true" className={styles.activityWeeks}>
            {weeks.map((week, weekIndex) => (
              <div className={styles.activityWeek} key={weekIndex}>
                {week.map((cell) => {
                  const label = cell.count
                    ? t("timeline.graph.dayActivity", { count: cell.count, date: dateFormatter.format(cell.date) })
                    : t("timeline.graph.dayEmpty", { date: dateFormatter.format(cell.date) });
                  const level = activityLevel(cell.count, activity.max_count);
                  return (
                    <span
                      className={cx(styles.activityCell, level > 0 && styles[`level${level}`], !cell.visible && styles.isOutside)}
                      data-activity-cell=""
                      data-activity-level={level}
                      key={cell.dateKey}
                      title={cell.visible ? label : undefined}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      <footer className={styles.activityFooter}>
        <span className={styles.activityLegend}>{t("timeline.graph.less")}{[0, 1, 2, 3, 4].map((level) => <i aria-hidden="true" className={cx(styles.activityCell, level > 0 && styles[`level${level}`])} data-activity-cell="" data-activity-level={level} key={level} />)}{t("timeline.graph.more")}</span>
      </footer>
    </>
  );
}

/** How many weeks run from the one holding `startDate` to the one holding `endDate`, both included. */
export function weeksCovering(startDate: string, endDate: string, weekStartsOn: UserPreferences["week_starts_on"]) {
  const weekStartDay = weekStartDays[weekStartsOn];
  const span = startOfWeek(parseDate(endDate), weekStartDay).getTime() - startOfWeek(parseDate(startDate), weekStartDay).getTime();
  return Math.round(span / (7 * DAY_MILLISECONDS)) + 1;
}

function buildWeeks(activity: ActivityDays, weekStartsOn: UserPreferences["week_starts_on"], weekCount: number): ActivityCell[][] {
  const counts = new Map(activity.days.map((day) => [day.date, day.count]));
  const endDate = parseDate(activity.end_date);
  const firstWeekStart = addDays(startOfWeek(endDate, weekStartDays[weekStartsOn]), -(weekCount - 1) * 7);
  return Array.from({ length: weekCount }, (_, weekIndex) => (
    Array.from({ length: 7 }, (_, dayIndex) => {
      const date = addDays(firstWeekStart, weekIndex * 7 + dayIndex);
      const dateKey = dateToKey(date);
      return {
        count: counts.get(dateKey) ?? 0,
        date,
        dateKey,
        visible: dateKey >= activity.start_date && dateKey <= activity.end_date
      };
    })
  ));
}

function buildMonthLabels(weeks: ActivityCell[][], language: UserPreferences["language"]) {
  const formatter = new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" });
  return weeks.map((week, index) => {
    const date = index === 0
      ? week.find((cell) => cell.visible)?.date
      : week.find((cell) => cell.visible && cell.date.getUTCDate() === 1)?.date;
    return date ? formatter.format(date) : "";
  });
}

function buildWeekdayLabels(weekStartsOn: UserPreferences["week_starts_on"], language: UserPreferences["language"]) {
  const formatter = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" });
  const startDay = weekStartDays[weekStartsOn];
  return Array.from({ length: 7 }, (_, index) => {
    const day = (startDay + index) % 7;
    if (![1, 3, 5].includes(day)) return "";
    return formatter.format(new Date(Date.UTC(2024, 0, 7 + day)));
  });
}

function activityLevel(count: number, maxCount: number) {
  if (count < 1 || maxCount < 1) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / maxCount) * 4)));
}

// An ISO weekday, 1 Monday to 7 Sunday; 2024-01-08 was a Monday.
export function formatWeekdayName(isoWeekday: number, language: UserPreferences["language"]) {
  return new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(2024, 0, 7 + isoWeekday)));
}

function parseDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function dateToKey(value: Date) {
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
}

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * DAY_MILLISECONDS);
}

function startOfWeek(value: Date, weekStartDay: number) {
  const distance = (value.getUTCDay() - weekStartDay + 7) % 7;
  return addDays(value, -distance);
}
