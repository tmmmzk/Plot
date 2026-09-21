import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import { getStatsActivity } from "../../api/activity";
import type { StatsActivity } from "../../types/activity";
import type { UserPreferences } from "../../types/preferences";
import { LoadingSpinner, Notice } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";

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
  const activityQuery = useQuery({ queryKey: queryKeys.statsActivity, queryFn: getStatsActivity });
  const weeks = useMemo(
    () => activityQuery.data ? buildWeeks(activityQuery.data, preferences.week_starts_on) : [],
    [activityQuery.data, preferences.week_starts_on]
  );

  return (
    <section aria-label="활동 기록" className="timelineActivitySection">
      {activityQuery.data && <ActivitySummary activity={activityQuery.data} preferences={preferences} />}
      <div className="timelineActivityGraphPanel">
        <header className="timelineActivityGraphHeader">
          <h2>활동 기록</h2>
          {activityQuery.data && (
            <span>{`${activityQuery.data.active_days.toLocaleString(preferences.locale)}일 활동`}</span>
          )}
        </header>
        {activityQuery.isLoading && (
          <div className="timelineActivityLoading"><LoadingSpinner label="활동 기록 불러오는 중" /></div>
        )}
        {activityQuery.error && <Notice state="error">{activityQuery.error.message}</Notice>}
        {activityQuery.data && (
          <ActivityGraph
            activity={activityQuery.data}
            locale={preferences.locale}
            weekStartsOn={preferences.week_starts_on}
            weeks={weeks}
          />
        )}
      </div>
    </section>
  );
}

function ActivitySummary({ activity, preferences }: { activity: StatsActivity; preferences: UserPreferences }) {
  const currentStreak = calculateCurrentStreak(activity);
  const activeWeekday = mostActiveWeekday(activity);
  return (
    <dl aria-label="활동 요약" className="timelineActivityMetrics">
      <ActivityMetric
        label="연속 기록"
        unit="일"
        value={currentStreak.toLocaleString(preferences.locale)}
      />
      <ActivityMetric
        label="활동적인 요일"
        value={activeWeekday === null ? "-" : formatWeekdayName(activeWeekday, preferences.locale)}
      />
      <ActivityMetric
        label="최근 1년 활동"
        unit="건"
        value={activity.total_count.toLocaleString(preferences.locale)}
      />
    </dl>
  );
}

function ActivityMetric({ label, unit, value }: { label: string; unit?: string; value: string }) {
  return (
    <div className="timelineActivityMetric">
      <dt>{label}</dt>
      <dd><strong>{value}</strong>{unit && <span>{unit}</span>}</dd>
    </div>
  );
}

function ActivityGraph({
  activity,
  locale,
  weekStartsOn,
  weeks
}: {
  activity: StatsActivity;
  locale: UserPreferences["locale"];
  weekStartsOn: UserPreferences["week_starts_on"];
  weeks: ActivityCell[][];
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const monthLabels = buildMonthLabels(weeks, locale);
  const weekdayLabels = buildWeekdayLabels(weekStartsOn, locale);
  const dateFormatter = new Intl.DateTimeFormat(locale, {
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
      <div className="timelineActivityScroller" ref={scrollerRef}>
        <div
          aria-label={`최근 1년 동안 활동 ${activity.total_count}건을 표시한 그래프`}
          className="timelineActivityGraph"
          role="img"
        >
          <div aria-hidden="true" className="timelineActivityMonths">
            {monthLabels.map((label, index) => <span key={index}>{label}</span>)}
          </div>
          <div aria-hidden="true" className="timelineActivityWeekdays">
            {weekdayLabels.map((label, index) => <span key={index}>{label}</span>)}
          </div>
          <div aria-hidden="true" className="timelineActivityWeeks">
            {weeks.map((week, weekIndex) => (
              <div className="timelineActivityWeek" key={weekIndex}>
                {week.map((cell) => {
                  const label = cell.count
                    ? `${dateFormatter.format(cell.date)} · 활동 ${cell.count}건`
                    : `${dateFormatter.format(cell.date)} · 활동 없음`;
                  return (
                    <span
                      className={`timelineActivityCell level${activityLevel(cell.count, activity.max_count)}${cell.visible ? "" : " isOutside"}`}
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
      <footer className="timelineActivityFooter">
        <span className="timelineActivityLegend">
          적음
          {[0, 1, 2, 3, 4].map((level) => <i aria-hidden="true" className={`timelineActivityCell level${level}`} key={level} />)}
          많음
        </span>
      </footer>
    </>
  );
}

function buildWeeks(activity: StatsActivity, weekStartsOn: UserPreferences["week_starts_on"]): ActivityCell[][] {
  const counts = new Map(activity.days.map((day) => [day.date, day.count]));
  const endDate = parseDate(activity.end_date);
  const firstWeekStart = addDays(startOfWeek(endDate, weekStartDays[weekStartsOn]), -(VISIBLE_WEEKS - 1) * 7);
  return Array.from({ length: VISIBLE_WEEKS }, (_, weekIndex) => (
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

function buildMonthLabels(weeks: ActivityCell[][], locale: UserPreferences["locale"]) {
  const formatter = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  return weeks.map((week, index) => {
    const date = index === 0
      ? week.find((cell) => cell.visible)?.date
      : week.find((cell) => cell.visible && cell.date.getUTCDate() === 1)?.date;
    return date ? formatter.format(date) : "";
  });
}

function buildWeekdayLabels(weekStartsOn: UserPreferences["week_starts_on"], locale: UserPreferences["locale"]) {
  const formatter = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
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

function calculateCurrentStreak(activity: StatsActivity) {
  const days = [...activity.days].sort((left, right) => left.date.localeCompare(right.date));
  let cursor = days.length - 1;
  if (days[cursor]?.date === activity.end_date && days[cursor]?.count === 0) cursor -= 1;
  let current = 0;
  while (cursor >= 0 && days[cursor].count > 0) {
    current += 1;
    cursor -= 1;
  }
  return current;
}

function mostActiveWeekday(activity: StatsActivity) {
  const counts = Array.from({ length: 7 }, () => 0);
  const latestDates = Array.from({ length: 7 }, () => "");
  activity.days.forEach((day) => {
    const weekday = parseDate(day.date).getUTCDay();
    counts[weekday] += day.count;
    if (day.count > 0) latestDates[weekday] = day.date;
  });
  let bestWeekday: number | null = null;
  counts.forEach((count, weekday) => {
    if (count < 1) return;
    if (
      bestWeekday === null
      || count > counts[bestWeekday]
      || (count === counts[bestWeekday] && latestDates[weekday] > latestDates[bestWeekday])
    ) {
      bestWeekday = weekday;
    }
  });
  return bestWeekday;
}

function formatWeekdayName(weekday: number, locale: UserPreferences["locale"]) {
  return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(2024, 0, 7 + weekday)));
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
