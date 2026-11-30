import { useT, type Translate } from "../../i18n";
import {
  faCalendarDay,
  faChevronLeft,
  faChevronRight,
  faList,
  faRotate,
  faTableCellsLarge,
  faWandMagicSparkles
} from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useCallback, useMemo, useRef, useState } from "react";

import { getReleaseEvents, refreshReleaseSchedules } from "../../api/releaseSchedules";
import { CalendarSubscriptionDialog } from "./CalendarSubscriptionDialog";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import type { CalendarView } from "../../app/routing";
import type { ReleaseEvent } from "../../types/releaseSchedules";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, EmptyState, IconButton, LoadingSpinner, Notice, OverflowText, PageHeading, PageScreen, SegmentedControl, Tooltip, isClipped } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { episodeNumbersLabel, seasonNumberLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { cx } from "../../lib/cx";
import styles from "./calendar.module.css";

type CalendarScreenProps = {
  month?: string;
  preferences: UserPreferences;
  view?: CalendarView;
  onChange: (month: string, view: CalendarView) => void;
  onOpenWork: (item: ReleaseEvent["item"]) => void;
};

const weekStartIndexes: Record<UserPreferences["week_starts_on"], number> = {
  sunday: 0,
  monday: 1,
  saturday: 6
};

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function monthKey(date: Date) {
  return localDateKey(date).slice(0, 7);
}

function selectedMonth(value?: string) {
  if (value && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value)) {
    const [year, month] = value.split("-").map(Number);
    return new Date(year, month - 1, 1);
  }
  const today = new Date();
  return new Date(today.getFullYear(), today.getMonth(), 1);
}

function addMonths(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function eventDateKey(event: ReleaseEvent) {
  if (event.precision === "date" && event.release_date) return event.release_date;
  const date = new Date(event.airs_at);
  return Number.isNaN(date.getTime()) ? "" : localDateKey(date);
}

function formatTime(value: string, preferences: UserPreferences) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
}

// A game's platforms named in full up to this many; more are summed up. The backend's release_name matches.
const PLATFORMS_SHOWN = 3;
// The kinds of work and the countries (MetadataCountry) a release is named by.
const RELEASE_MEDIA_TYPES = ["movie", "tv", "anime", "manga", "game", "book"] as const;
const RELEASE_COUNTRIES = ["KR", "US", "JP"] as const;
type NamedRelease = Pick<ReleaseEvent, "label" | "release_type" | "region" | "platforms"> & { item: Pick<ReleaseEvent["item"], "media_type"> };

/** A release's name: TMDB's kind of release or else its work's kind, with the country it is dated for or the
 * platforms a game comes out on. One saved before these fields keeps its old name. */
export function releaseName(t: Translate, event: NamedRelease) {
  if (event.label) return event.label;
  const mediaType = RELEASE_MEDIA_TYPES.find((type) => type === event.item.media_type);
  let name = event.release_type
    ? t(`calendar.release.types.${event.release_type}`)
    : mediaType ? t(`calendar.release.byMediaType.${mediaType}`) : t("calendar.event.release");
  const country = RELEASE_COUNTRIES.find((code) => code === event.region);
  if (country) name = t("calendar.release.withCountry", { country: t(`calendar.release.countries.${country}`), release: name });
  if (event.platforms.length) {
    const platforms = event.platforms.slice(0, PLATFORMS_SHOWN).join(", ");
    name = event.platforms.length > PLATFORMS_SHOWN
      ? t("calendar.release.withMorePlatforms", { release: name, platforms })
      : t("calendar.release.withPlatforms", { release: name, platforms });
  }
  return name;
}

export function eventDescriptor(
  t: Translate,
  event: Pick<ReleaseEvent, "kind" | "season_number" | "episode_numbers"> & NamedRelease,
  compact = false
) {
  if (event.kind === "release") return releaseName(t, event);
  if (event.episode_numbers.length === 0) return event.label || t("media.progressUnits.episode");
  if (compact) {
    const episodes = episodeNumbersLabel(event.episode_numbers, (number) => `E${String(number).padStart(2, "0")}`);
    if (event.season_number === null) return `EP ${episodeNumbersLabel(event.episode_numbers)}`;
    return event.season_number === 0 ? t("calendar.event.special", { episodes }) : `S${String(event.season_number).padStart(2, "0")}${episodes}`;
  }
  const season = event.season_number === null ? "" : `${seasonNumberLabel(t, event.season_number)} `;
  return t("calendar.event.episodes", { season, episodes: episodeNumbersLabel(event.episode_numbers) });
}

function CalendarEventButton({
  event,
  preferences,
  variant,
  onOpenWork
}: {
  event: ReleaseEvent;
  preferences: UserPreferences;
  variant: CalendarView;
  onOpenWork: (item: ReleaseEvent["item"]) => void;
}) {
  const t = useT();
  const time = event.precision === "date" ? null : formatTime(event.airs_at, preferences);
  const descriptor = eventDescriptor(t, event);
  const details = [
    descriptor,
    event.label && event.kind === "episode" ? event.label : null,
    time
  ].filter(Boolean).join(" · ");
  if (variant === "list") {
    return (
      <button
        aria-label={`${event.item.title} ${details}`}
        className={styles.listEvent}
        onClick={() => onOpenWork(event.item)}
        type="button"
      >
        <span className={styles.listPoster}>
          {event.item.images.poster.url
            ? <img alt="" src={event.item.images.poster.url} />
            : <FontAwesomeIcon icon={faWandMagicSparkles} />}
        </span>
        <span className={styles.listCopy}>
          <OverflowText as="strong" focusParent tooltip={event.item.title}>{event.item.title}</OverflowText>
          <OverflowText tooltip={details}>{details}</OverflowText>
        </span>
        {time && <time dateTime={event.airs_at}>{time}</time>}
      </button>
    );
  }

  return <CalendarGridEvent details={details} event={event} onOpenWork={onOpenWork} time={time} />;
}

// A month cell's event, whose tooltip spells out the title and details only once either line is cut off, which is read
// when it would open.
function CalendarGridEvent({
  details,
  event,
  onOpenWork,
  time
}: {
  details: string;
  event: ReleaseEvent;
  onOpenWork: (item: ReleaseEvent["item"]) => void;
  time: string | null;
}) {
  const t = useT();
  const descriptor = eventDescriptor(t, event, true);
  const titleRef = useRef<HTMLElement>(null);
  const metaRef = useRef<HTMLSpanElement>(null);
  const canOpen = useCallback(() => isClipped(titleRef.current) || isClipped(metaRef.current), []);
  return (
    <Tooltip announce={false} canOpen={canOpen} content={`${event.item.title} · ${details}`}>
      {(triggerProps) => (
        <button
          {...triggerProps}
          aria-label={`${event.item.title} · ${details}`}
          className={styles.gridEvent}
          onClick={() => onOpenWork(event.item)}
          type="button"
        >
          <span className={styles.gridEventCopy}>
            <strong ref={titleRef}>{event.item.title}</strong>
            <span className={styles.gridEventMeta} ref={metaRef}><b>{descriptor}</b>{time && <time dateTime={event.airs_at}>{time}</time>}</span>
          </span>
        </button>
      )}
    </Tooltip>
  );
}

export function CalendarScreen({ month, onChange, onOpenWork, preferences, view }: CalendarScreenProps) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const currentMonth = useMemo(() => selectedMonth(month), [month]);
  const currentMonthKey = monthKey(currentMonth);
  const nextMonth = addMonths(currentMonth, 1);
  const resolvedView: CalendarView = view ?? "grid";
  const rangeStart = `${currentMonthKey}-01`;
  const rangeEnd = `${monthKey(nextMonth)}-01`;
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [subscriptionOpen, setSubscriptionOpen] = useState(false);
  const todayKey = localDateKey(new Date());
  const todayMonthKey = todayKey.slice(0, 7);

  const calendarQuery = useQuery({
    queryKey: queryKeys.releaseEvents.range(rangeStart, rangeEnd),
    queryFn: ({ signal }) => getReleaseEvents(rangeStart, rangeEnd, signal)
  });
  const refreshMutation = useMutation({
    mutationFn: () => refreshReleaseSchedules(),
    onSuccess: (result) => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.releaseEvents.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.library.root })
      ]);
      showToast(
        result.media_count
          ? t("calendar.screen.refreshed", { count: result.media_count })
          : t("calendar.screen.nothingToRefresh")
      );
    },
    onError: (error) => showToast(error.message || t("calendar.screen.refreshFailed"), "error")
  });

  const eventsByDate = useMemo(() => {
    const grouped = new Map<string, ReleaseEvent[]>();
    for (const event of calendarQuery.data?.events ?? []) {
      const key = eventDateKey(event);
      if (!key) continue;
      grouped.set(key, [...(grouped.get(key) ?? []), event]);
    }
    return grouped;
  }, [calendarQuery.data?.events]);

  const firstWeekday = weekStartIndexes[preferences.week_starts_on];
  const weekdayHeaders = Array.from({ length: 7 }, (_, index) => {
    const weekday = (firstWeekday + index) % 7;
    const anchor = new Date(2024, 0, 7 + weekday);
    return new Intl.DateTimeFormat(preferences.locale, { weekday: "short" }).format(anchor);
  });
  const daysInMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();
  const leadingDays = (currentMonth.getDay() - firstWeekday + 7) % 7;
  const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7;
  const calendarCells = Array.from({ length: cellCount }, (_, index) => {
    const day = index - leadingDays + 1;
    return day >= 1 && day <= daysInMonth ? day : null;
  });
  const monthLabel = new Intl.DateTimeFormat(preferences.locale, {
    month: "long",
    year: "numeric"
  }).format(currentMonth);
  const listDays = [...eventsByDate.entries()].sort(([left], [right]) => left.localeCompare(right));
  const selectedDayEvents = selectedDayKey ? eventsByDate.get(selectedDayKey) ?? [] : [];
  const isInitialSync = refreshMutation.isPending && !(calendarQuery.data?.events.length);
  const emptyMessage = calendarQuery.data?.eligible_media_count === 0
    ? t("calendar.screen.emptyLibrary")
    : t("calendar.screen.emptyMonth");

  const changeMonth = (target: Date) => onChange(monthKey(target), resolvedView);
  const changeView = (nextView: CalendarView) => onChange(currentMonthKey, nextView);

  return (
    <PageScreen className={styles.page} utility>
      <PageHeading
        className={styles.heading}
        actions={(
          <div className={styles.headingActions}>
          <ActionButton onClick={() => setSubscriptionOpen(true)} size="compact">{t("calendar.subscription.title")}</ActionButton>
          <ActionButton
            aria-label={refreshMutation.isPending ? t("calendar.screen.syncing") : t("calendar.screen.refresh")}
            className={styles.refreshButton}
            loading={refreshMutation.isPending}
            loadingLabel={<span className={styles.refreshLabel}>{t("calendar.screen.syncingShort")}</span>}
            onClick={() => refreshMutation.mutate()}
            size="compact"
          >
            <FontAwesomeIcon className={styles.refreshIcon} icon={faRotate} /><span className={styles.refreshLabel}>{t("calendar.screen.refresh")}</span>
          </ActionButton>
          </div>
        )}
        title={t("calendar.screen.title")}
      />

      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.dateControls}>
            <div className={styles.monthNavigator}>
              <IconButton className={styles.monthButton} label={t("calendar.screen.previousMonth")} onClick={() => changeMonth(addMonths(currentMonth, -1))}>
                <FontAwesomeIcon icon={faChevronLeft} />
              </IconButton>
              <strong>{monthLabel}</strong>
              <IconButton className={styles.monthButton} label={t("calendar.screen.nextMonth")} onClick={() => changeMonth(nextMonth)}>
                <FontAwesomeIcon icon={faChevronRight} />
              </IconButton>
            </div>
            <ActionButton
              className={styles.todayButton}
              disabled={currentMonthKey === todayMonthKey}
              onClick={() => changeMonth(selectedMonth(todayMonthKey))}
            >
              <FontAwesomeIcon icon={faCalendarDay} /><span>{t("common.nextRelease.today")}</span>
            </ActionButton>
          </div>
          <div className={styles.viewControls}>
            <SegmentedControl
              ariaLabel={t("calendar.screen.view")}
              className={styles.viewMode}
              onChange={changeView}
              options={[
                { label: <><FontAwesomeIcon icon={faTableCellsLarge} /><span>{t("calendar.screen.monthly")}</span></>, value: "grid" },
                { label: <><FontAwesomeIcon icon={faList} /><span>{t("calendar.screen.list")}</span></>, value: "list" }
              ]}
              value={resolvedView}
            />
          </div>
        </div>

        {calendarQuery.error && (
          <Notice className={styles.notice} state="error">
            {calendarQuery.error.message}
            <ActionButton disabled={calendarQuery.isFetching} onClick={() => void calendarQuery.refetch()}>{t("app.retry")}</ActionButton>
          </Notice>
        )}
        {!calendarQuery.error && refreshMutation.error && !calendarQuery.data?.events.length && (
          <Notice className={styles.notice} state="error">{refreshMutation.error.message}</Notice>
        )}
        {/* A month not read yet, such as while offline, waits; one that could not be read shows no days rather than empty ones. */}
        {calendarQuery.isPending || isInitialSync ? (
          <div className={styles.loading}><LoadingSpinner label={t("calendar.screen.loading")} /></div>
        ) : !calendarQuery.data ? null : resolvedView === "grid" ? (
          <div className={styles.gridViewport}>
            <div className={styles.weekdays} role="row">
              {weekdayHeaders.map((header, index) => <span key={`${header}-${index}`} role="columnheader">{header}</span>)}
            </div>
            <div className={styles.grid} role="grid">
              {calendarCells.map((day, index) => {
                if (day === null) {
                  return (
                    <Fragment key={`outside-${index}`}>
                      <div aria-hidden="true" className={cx(styles.day, styles.desktopDay, styles.isOutside)} />
                      <div aria-hidden="true" className={cx(styles.day, styles.mobileDay, styles.isOutside)} />
                    </Fragment>
                  );
                }
                const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
                const key = localDateKey(date);
                const dayEvents = eventsByDate.get(key) ?? [];
                const dayClassName = cx(styles.day, key === todayKey && styles.isToday);
                return (
                  <Fragment key={key}>
                    <div className={cx(dayClassName, styles.desktopDay)} role="gridcell">
                      <time className={styles.dayNumber} dateTime={key}>{day}</time>
                      <div className={styles.dayEvents}>
                        {dayEvents.map((event) => (
                          <CalendarEventButton
                            event={event}
                            key={event.id}
                            preferences={preferences}
                            variant="grid"
                            onOpenWork={onOpenWork}
                          />
                        ))}
                      </div>
                    </div>
                    {dayEvents.length > 0 ? (
                      <button
                        aria-label={t("calendar.screen.showDay", { date: key, count: dayEvents.length })}
                        className={cx(dayClassName, styles.mobileDay)}
                        onClick={() => setSelectedDayKey(key)}
                        role="gridcell"
                        type="button"
                      >
                        <time className={styles.dayNumber} dateTime={key}>{day}</time>
                        <span className={styles.mobileDayEvents}>
                          {dayEvents.slice(0, 2).map((event) => (
                            <span className={styles.mobileArtwork} key={event.id} title={event.item.title}>
                              {event.item.images.poster.url ? <img alt="" src={event.item.images.poster.url} /> : <span>{event.kind === "episode" ? event.episode_number : t("calendar.screen.schedule")}</span>}
                            </span>
                          ))}
                          {dayEvents.length > 2 && <span className={styles.mobileMore}>+{dayEvents.length - 2}</span>}
                        </span>
                      </button>
                    ) : (
                      <div className={cx(dayClassName, styles.mobileDay)} role="gridcell">
                        <time className={styles.dayNumber} dateTime={key}>{day}</time>
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
          </div>
        ) : listDays.length === 0 ? (
          <EmptyState className={styles.empty} description={t("calendar.screen.emptyDescription")} title={emptyMessage} />
        ) : (
          <div className={styles.list}>
            {listDays.map(([key, events]) => {
              const [year, monthNumber, day] = key.split("-").map(Number);
              const date = new Date(year, monthNumber - 1, day);
              const label = new Intl.DateTimeFormat(preferences.locale, {
                day: "numeric",
                month: "long",
                weekday: "short"
              }).format(date);
              return (
                <section className={styles.listDay} data-testid={`calendar-day-${key}`} key={key}>
                  <header>
                    <div><time dateTime={key}>{label}</time>{key === todayKey && <span>{t("common.nextRelease.today")}</span>}</div>
                    <small>{t("calendar.screen.eventCount", { count: events.length })}</small>
                  </header>
                  {events.map((event) => (
                    <CalendarEventButton
                      event={event}
                      key={event.id}
                      preferences={preferences}
                      variant="list"
                      onOpenWork={onOpenWork}
                    />
                  ))}
                </section>
              );
            })}
          </div>
        )}
      </div>

      <DialogPresence>{selectedDayKey && (
        <DialogFrame
          className={styles.daySheet}
          onClose={() => setSelectedDayKey(null)}
          title={t("calendar.screen.dayTitle", { date: new Intl.DateTimeFormat(preferences.locale, {
            day: "numeric",
            month: "long",
            weekday: "short"
          }).format(new Date(`${selectedDayKey}T00:00:00`)) })}
          variant="sheet"
        >
          {selectedDayEvents.map((event) => (
            <CalendarEventButton
              event={event}
              key={event.id}
              preferences={preferences}
              variant="list"
              onOpenWork={(item) => {
                setSelectedDayKey(null);
                onOpenWork(item);
              }}
            />
          ))}
        </DialogFrame>
      )}</DialogPresence>
      <DialogPresence>{subscriptionOpen && <CalendarSubscriptionDialog
        end={rangeEnd}
        onClose={() => setSubscriptionOpen(false)}
        start={rangeStart}
      />}</DialogPresence>
    </PageScreen>
  );
}

