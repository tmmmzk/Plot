import { useT } from "../../i18n";
import { applyEpisodeWatchChange } from "../../lib/trackingCache";
import { sortEpisodeWatches } from "../../lib/librarySelectors";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowUpRightFromSquare, faPlus, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { createEpisodeWatch, deleteEpisodeWatch, deleteTrackingEvent } from "../../api/library";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import type { EpisodeWatch, MediaItem, StructureItem, TrackingEvent } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, IconButton, Notice, OverflowText } from "../../components/ui";
import { activityEventText, formatActivityTime } from "./activityText";
import { queryKeys } from "../../lib/queryKeys";
import { cx } from "../../lib/cx";
import activityStyles from "./TrackingActivityDialogs.module.css";

export function EpisodeWatchDialog({
  entryId,
  episode,
  error,
  loading,
  onClose,
  onDeleted,
  onSaved,
  preferences,
  seasonNumber,
  watches
}: {
  entryId: number;
  episode: StructureItem;
  error?: string;
  loading: boolean;
  onClose: () => void;
  onDeleted: () => void;
  onSaved: () => void;
  preferences: UserPreferences;
  seasonNumber: number;
  watches: EpisodeWatch[];
}) {
  const queryClient = useQueryClient();
  const [watchedAt, setWatchedAt] = useState(() => dateTimeLocalValue(new Date()));
  const [deletingWatch, setDeletingWatch] = useState<EpisodeWatch | null>(null);
  const createMutation = useMutation({
    mutationFn: (value: string) => createEpisodeWatch(entryId, seasonNumber, episode.number!, episode.id, new Date(value).toISOString()),
    onSuccess: (change) => {
      void applyEpisodeWatchChange(queryClient, change);
      onSaved();
      setWatchedAt(dateTimeLocalValue(new Date()));
    }
  });
  const deleteMutation = useMutation({
    mutationFn: (watchId: number) => deleteEpisodeWatch(watchId),
    onSuccess: (change) => {
      void applyEpisodeWatchChange(queryClient, change);
      onDeleted();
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
        confirmLabel: "시청 기록 삭제",
        subject: episode.title,
        description: <>{formatEpisodeWatchTime(deletingWatch, preferences)} 시청 기록을 삭제합니다. 시즌 진행도가 다시 계산됩니다.</>,
        error: deleteMutation.error?.message,
        loading: deleteMutation.isPending,
        loadingLabel: "시청 기록 삭제 중",
        onCancel: cancelDelete,
        onConfirm: () => deleteMutation.mutate(deletingWatch.id),
        title: "시청 기록 삭제"
      } : null}
      title="에피소드 추적"
      onClose={onClose}
    >
      <div className={activityStyles.mediaSummary}>
        {episode.image_url ? <img alt="" src={episode.image_url} /> : <span className={activityStyles.imagePlaceholder}>E{episode.number}</span>}
        <div>
          <OverflowText as="strong" tooltip={episode.title}>{episode.title}</OverflowText>
          <span>시즌 {seasonNumber} · 에피소드 {episode.number}</span>
          <em>시청 {watches.length}회</em>
        </div>
        {/* The episode card opens this dialog, so the provider's page is reached from here. */}
        {episode.external_url && (
          <a aria-label={`${episode.title} 원본 열기`} className={activityStyles.externalLink} href={episode.external_url} rel="noreferrer" target="_blank" title="원본 열기">
            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
          </a>
        )}
      </div>

      {loading && <Notice state="loading">시청 기록을 불러오는 중입니다</Notice>}
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !error && !sortedWatches.length && <p className={activityStyles.empty}>시청 시각을 선택해 첫 기록을 추가해 보세요.</p>}
      {!!sortedWatches.length && (
        <section className={cx(activityStyles.section, activityStyles.historySection)}>
        <div className={activityStyles.sectionHeading}>
          <h3>시청 기록</h3>
          <span>{sortedWatches.length}회</span>
        </div>
        <ol className={activityStyles.historyList}>
          {sortedWatches.map((watch) => (
              <li key={watch.id}>
                <div className={activityStyles.historyInfo}>
                  <strong>{formatEpisodeWatchTime(watch, preferences)}</strong>
                  <span>{watch.playthrough > 1 ? `${watch.playthrough}회차 기록` : "첫 회차 기록"}</span>
                </div>
                <div className={activityStyles.historyActions}>
                  <IconButton disabled={!!deletingWatch || createMutation.isPending} label="시청 기록 삭제" onClick={() => { deleteMutation.reset(); setDeletingWatch(watch); }} title="시청 기록 삭제"><FontAwesomeIcon icon={faTrashCan} /></IconButton>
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
        <div className={activityStyles.sectionHeading}><h3>새 시청 기록</h3></div>
        <div className={activityStyles.addControls}>
          <EpisodeWatchDateTimeFields preferences={preferences} value={watchedAt} onChange={setWatchedAt} />
          <ActionButton variant="primary" disabled={!isCompleteWatchDateTime(watchedAt)} loading={createMutation.isPending} loadingLabel="추가 중" type="submit"><FontAwesomeIcon icon={faPlus} />기록 추가</ActionButton>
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
      <label className={activityStyles.dateField}><span>날짜</span><input max={dateTimeLocalValue(new Date()).slice(0, 10)} required type="date" value={date} onChange={(event) => setParts(event.target.value, hour24, minute)} /></label>
      <label className={activityStyles.timeField}>
        <span>시각</span>
        <div>
          {isTwelveHour && <select aria-label="오전 또는 오후" value={period} onChange={(event) => setPeriod(event.target.value)}><option value="am">{periodLabels.am}</option><option value="pm">{periodLabels.pm}</option></select>}
          <select aria-label="시" value={displayHour} onChange={(event) => setDisplayHour(event.target.value)}>
            {Array.from({ length: isTwelveHour ? 12 : 24 }, (_, index) => {
              const hour = String(isTwelveHour ? index + 1 : index).padStart(2, "0");
              return <option key={hour} value={hour}>{hour}</option>;
            })}
          </select>
          <span>:</span>
          <select aria-label="분" value={minute} onChange={(event) => setParts(date, hour24, event.target.value)}>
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

function formatEpisodeWatchTime(watch: EpisodeWatch, preferences: UserPreferences) {
  return watch.watched_at_unknown || !watch.watched_at ? "날짜 미상" : formatActivityTime(watch.watched_at, preferences);
}


export function ActivityHistoryDialog({
  error,
  events,
  item,
  loading,
  preferences,
  onClose
}: {
  error?: string;
  events: TrackingEvent[];
  item: Pick<MediaItem, "id" | "media_type" | "progress_unit">;
  loading: boolean;
  preferences: UserPreferences;
  onClose: () => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [deletingEvent, setDeletingEvent] = useState<TrackingEvent | null>(null);
  const deleteMutation = useMutation({
    mutationFn: (eventId: number) => deleteTrackingEvent(eventId),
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
        confirmLabel: "활동 기록 삭제",
        subject: activityEventText(t, deletingEvent, item),
        description: "이 활동을 히스토리에서 삭제합니다. 현재 상태와 진행도는 유지됩니다.",
        error: deleteMutation.error?.message,
        loading: deleteMutation.isPending,
        loadingLabel: "활동 기록 삭제 중",
        onCancel: cancelDelete,
        onConfirm: () => deleteMutation.mutate(deletingEvent.id),
        title: "활동 기록 삭제"
      } : null}
      title="활동 히스토리"
      onClose={onClose}
    >
      {loading && <Notice state="loading">활동을 불러오는 중입니다</Notice>}
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !error && !events.length && <Notice>아직 기록된 활동이 없습니다</Notice>}
      {!!events.length && (
        <ol className={activityStyles.activityHistoryList}>
          {events.map((event) => (
            <li key={event.id}>
              <div>
                <strong>{activityEventText(t, event, item)}</strong>
                <span>{item.media_type !== "game" && event.record.playthrough > 1 ? `${event.record.playthrough}회차 · ` : ""}{formatActivityTime(event.occurred_at, preferences)}</span>
              </div>
              <IconButton

                disabled={!!deletingEvent}
                label={`${activityEventText(t, event, item)} 삭제`}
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
