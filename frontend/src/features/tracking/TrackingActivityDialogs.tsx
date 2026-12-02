import { type Translate, useT } from "../../i18n";
import { applyEpisodeWatchChange } from "../../lib/trackingCache";
import { playthroughArgs, playthroughLabel, sortEpisodeWatches } from "../../lib/librarySelectors";
import { episodeTitle } from "../../lib/mediaDefinitions";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowUpRightFromSquare, faPlus, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { createEpisodeWatch, deleteEpisodeWatch, deleteTrackingEvent } from "../../api/library";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import type { EpisodeWatch, MediaItem, StructureItem, TrackingEvent } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, IconButton, LoadError, Notice, OverflowText } from "../../components/ui";
import { activityEventText } from "./activityText";
import { queryKeys } from "../../lib/queryKeys";
import { cx } from "../../lib/cx";
import { formatDateTime } from "../../lib/format";
import activityStyles from "./TrackingActivityDialogs.module.css";

export function EpisodeWatchDialog({
  entryId,
  episode,
  error,
  loading,
  onClose,
  onRetry,
  preferences,
  retrying,
  seasonNumber,
  watches
}: {
  entryId: number;
  episode: StructureItem;
  error?: string;
  loading: boolean;
  onClose: () => void;
  // Reads the watches again once they failed.
  onRetry: () => void;
  preferences: UserPreferences;
  // While that read is on its way, so the retry waits for it rather than starting it over.
  retrying: boolean;
  seasonNumber: number;
  watches: EpisodeWatch[];
}) {
  const t = useT();
  const title = episodeTitle(t, episode);
  const queryClient = useQueryClient();
  const [watchedAt, setWatchedAt] = useState(() => dateTimeLocalValue(new Date()));
  const [deletingWatch, setDeletingWatch] = useState<EpisodeWatch | null>(null);
  const createMutation = useMutation({
    mutationFn: (value: string) => createEpisodeWatch(entryId, seasonNumber, episode.number!, episode.id, new Date(value).toISOString()),
    onSuccess: (change) => {
      void applyEpisodeWatchChange(queryClient, change);
      setWatchedAt(dateTimeLocalValue(new Date()));
    }
  });
  const deleteMutation = useMutation({
    mutationFn: (watchId: number) => deleteEpisodeWatch(watchId),
    onSuccess: (change) => {
      void applyEpisodeWatchChange(queryClient, change);
      setDeletingWatch(null);
    }
  });
  const mutationError = createMutation.error?.message;
  const sortedWatches = sortEpisodeWatches(watches);
  const cancelDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.reset();
    setDeletingWatch(null);
  };

  return (
    <DialogFrame
      question={deletingWatch ? {
        confirmLabel: t("tracking.watch.delete"),
        subject: title,
        description: t("tracking.watch.deleteDescription", { time: formatEpisodeWatchTime(t, deletingWatch, preferences) }),
        error: deleteMutation.error?.message,
        loading: deleteMutation.isPending,
        loadingLabel: t("tracking.watch.deleting"),
        onCancel: cancelDelete,
        onConfirm: () => deleteMutation.mutate(deletingWatch.id),
        title: t("tracking.watch.delete")
      } : null}
      title={t("tracking.watch.title")}
      onClose={onClose}
    >
      <div className={activityStyles.mediaSummary}>
        {episode.image_url ? <img alt="" src={episode.image_url} /> : <span className={activityStyles.imagePlaceholder}>E{episode.number}</span>}
        <div>
          <OverflowText as="strong" tooltip={title}>{title}</OverflowText>
          <span>{t("tracking.watch.episode", { season: seasonNumber, episode: episode.number ?? "" })}</span>
          <em>{t("tracking.watch.count", { count: watches.length })}</em>
        </div>
        {/* The episode card opens this dialog, so the provider's page is reached from here. */}
        {episode.external_url && (
          <a aria-label={t("detail.structure.openOriginal", { title })} className={activityStyles.externalLink} href={episode.external_url} rel="noreferrer" target="_blank" title={t("detail.structure.original")}>
            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
          </a>
        )}
      </div>

      {loading && <Notice state="loading">{t("tracking.watch.loading")}</Notice>}
      {error && <LoadError disabled={retrying} message={error} onRetry={onRetry} />}
      {!loading && !error && !sortedWatches.length && <Notice>{t("tracking.watch.empty")}</Notice>}
      {!!sortedWatches.length && (
        <section className={cx(activityStyles.section, activityStyles.historySection)}>
        <div className={activityStyles.sectionHeading}>
          <h3>{t("common.librarySelectors.watchRecords")}</h3>
          <span>{t("tracking.watch.historyCount", { count: sortedWatches.length })}</span>
        </div>
        <ol className={activityStyles.historyList}>
          {sortedWatches.map((watch) => (
              <li key={watch.id}>
                <div className={activityStyles.historyInfo}>
                  <strong>{formatEpisodeWatchTime(t, watch, preferences)}</strong>
                  <span>{watch.playthrough > 1 ? t("tracking.watch.playthrough", playthroughArgs(watch.playthrough)) : t("tracking.watch.firstPlaythrough")}</span>
                </div>
                <div className={activityStyles.historyActions}>
                  <IconButton disabled={!!deletingWatch || createMutation.isPending} label={t("tracking.watch.delete")} onClick={() => { deleteMutation.reset(); setDeletingWatch(watch); }} title={t("tracking.watch.delete")}><FontAwesomeIcon icon={faTrashCan} /></IconButton>
                </div>
              </li>
          ))}
        </ol>
        </section>
      )}

      <form
        className={cx(activityStyles.addForm, activityStyles.section)}
        onSubmit={(event) => {
          event.preventDefault();
          if (!deletingWatch && !createMutation.isPending) createMutation.mutate(watchedAt);
        }}
      >
        <div className={activityStyles.sectionHeading}><h3>{t("tracking.watch.newWatch")}</h3></div>
        <div className={activityStyles.addControls}>
          <EpisodeWatchDateTimeFields preferences={preferences} value={watchedAt} onChange={setWatchedAt} />
          <ActionButton variant="primary" disabled={!isCompleteWatchDateTime(watchedAt)} loading={createMutation.isPending} loadingLabel={t("tracking.watch.adding")} type="submit"><FontAwesomeIcon icon={faPlus} />{t("tracking.watch.add")}</ActionButton>
        </div>
      </form>
      {mutationError && <Notice state="error">{mutationError}</Notice>}
    </DialogFrame>
  );
}

function EpisodeWatchDateTimeFields({
  onChange,
  preferences,
  value
}: {
  onChange: (value: string) => void;
  preferences: UserPreferences;
  value: string;
}) {
  const t = useT();
  const [date = "", time = "00:00"] = value.split("T");
  const [hourText = "00", minute = "00"] = time.split(":");
  const hour24 = Number(hourText) || 0;
  const isTwelveHour = preferences.time_format === "12h";
  const period = hour24 >= 12 ? "pm" : "am";
  const displayHour = String(isTwelveHour ? (hour24 % 12 || 12) : hour24).padStart(2, "0");
  const setParts = (nextDate: string, nextHour: number, nextMinute: string) => {
    onChange(`${nextDate}T${String(nextHour).padStart(2, "0")}:${nextMinute}`);
  };
  const setDisplayHour = (nextHour: string) => {
    const numeric = Number(nextHour);
    const nextHour24 = isTwelveHour
      ? (numeric % 12) + (period === "pm" ? 12 : 0)
      : numeric;
    setParts(date, nextHour24, minute);
  };
  const setPeriod = (nextPeriod: string) => {
    const base = hour24 % 12;
    setParts(date, base + (nextPeriod === "pm" ? 12 : 0), minute);
  };
  const periodLabels = preferences.locale === "en-US"
    ? { am: "AM", pm: "PM" }
    : preferences.locale === "ja-JP"
      ? { am: "午前", pm: "午後" }
      : { am: "오전", pm: "오후" };

  return (
    <div className={activityStyles.dateTimeFields}>
      <label className={activityStyles.dateField}><span>{t("tracking.watch.date")}</span><input max={dateTimeLocalValue(new Date()).slice(0, 10)} required type="date" value={date} onChange={(event) => setParts(event.target.value, hour24, minute)} /></label>
      <label className={activityStyles.timeField}>
        <span>{t("tracking.watch.time")}</span>
        <div>
          {isTwelveHour && <select aria-label={t("tracking.watch.period")} value={period} onChange={(event) => setPeriod(event.target.value)}><option value="am">{periodLabels.am}</option><option value="pm">{periodLabels.pm}</option></select>}
          <select aria-label={t("tracking.watch.hour")} value={displayHour} onChange={(event) => setDisplayHour(event.target.value)}>
            {Array.from({ length: isTwelveHour ? 12 : 24 }, (_, index) => {
              const hour = String(isTwelveHour ? index + 1 : index).padStart(2, "0");
              return <option key={hour} value={hour}>{hour}</option>;
            })}
          </select>
          <span>:</span>
          <select aria-label={t("tracking.watch.minute")} value={minute} onChange={(event) => setParts(date, hour24, event.target.value)}>
            {Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0")).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>
      </label>
    </div>
  );
}

function isCompleteWatchDateTime(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) && !Number.isNaN(new Date(value).getTime());
}

function dateTimeLocalValue(date: Date) {
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function formatEpisodeWatchTime(t: Translate, watch: EpisodeWatch, preferences: UserPreferences) {
  return watch.watched_at_unknown || !watch.watched_at ? t("tracking.watch.unknownDate") : (formatDateTime(watch.watched_at, preferences) ?? watch.watched_at);
}


export function ActivityHistoryDialog({
  error,
  events,
  item,
  loading,
  preferences,
  onClose,
  onRetry,
  retrying
}: {
  error?: string;
  events: TrackingEvent[];
  item: Pick<MediaItem, "id" | "media_type" | "progress_unit">;
  loading: boolean;
  preferences: UserPreferences;
  onClose: () => void;
  // Reads the history again once it failed.
  onRetry: () => void;
  // While that read is on its way, so the retry waits for it rather than starting it over.
  retrying: boolean;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [deletingEvent, setDeletingEvent] = useState<TrackingEvent | null>(null);
  const deleteMutation = useMutation({
    mutationFn: (eventId: number) => deleteTrackingEvent(eventId),
    // A read of the history already on its way left before the deletion, so it is dropped rather than let bring the
    // event back.
    onMutate: () => queryClient.cancelQueries({ queryKey: queryKeys.library.events(item.id) }),
    onSuccess: (_, eventId) => {
      queryClient.setQueryData<TrackingEvent[]>(queryKeys.library.events(item.id), (current) => current?.filter((event) => event.id !== eventId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.stats.activity });
      void queryClient.invalidateQueries({ queryKey: queryKeys.timeline });
      setDeletingEvent(null);
    }
  });
  const cancelDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.reset();
    setDeletingEvent(null);
  };
  return (
    <DialogFrame
      question={deletingEvent ? {
        confirmLabel: t("tracking.activity.delete"),
        subject: activityEventText(t, deletingEvent, item),
        description: t("tracking.activity.deleteDescription"),
        error: deleteMutation.error?.message,
        loading: deleteMutation.isPending,
        loadingLabel: t("tracking.activity.deleting"),
        onCancel: cancelDelete,
        onConfirm: () => deleteMutation.mutate(deletingEvent.id),
        title: t("tracking.activity.delete")
      } : null}
      title={t("tracking.activity.title")}
      onClose={onClose}
    >
      {loading && <Notice state="loading">{t("tracking.activity.loading")}</Notice>}
      {error && <LoadError disabled={retrying} message={error} onRetry={onRetry} />}
      {!loading && !error && !events.length && <Notice>{t("tracking.activity.empty")}</Notice>}
      {!!events.length && (
        <ol className={activityStyles.activityHistoryList}>
          {events.map((event) => (
            <li key={event.id}>
              <div>
                <strong>{activityEventText(t, event, item)}</strong>
                <span>{item.media_type !== "game" && event.record.playthrough > 1 ? `${playthroughLabel(t, item.media_type, event.record.playthrough)} · ` : ""}{(formatDateTime(event.occurred_at, preferences) ?? event.occurred_at)}</span>
              </div>
              <IconButton

                disabled={!!deletingEvent}
                label={t("tracking.activity.deleteLabel", { activity: activityEventText(t, event, item) })}
                onClick={() => { deleteMutation.reset(); setDeletingEvent(event); }}
              >
                <FontAwesomeIcon icon={faTrashCan} />
              </IconButton>

            </li>
          ))}
        </ol>
      )}
    </DialogFrame>
  );
}
