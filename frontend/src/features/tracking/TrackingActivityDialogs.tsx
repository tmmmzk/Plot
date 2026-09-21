import { invalidateTrackingQueries } from "../../lib/trackingCache";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faPlus, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { createEpisodeWatch, deleteEpisodeWatch, deleteTrackingEvent } from "../../api/library";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { dateTime } from "../../lib/format";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import type { EpisodeWatch, LibraryItem, StructureItem, TrackingEvent } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, IconButton, Notice, OverflowText } from "../../components/ui";
import { activityEventText, formatActivityTime } from "./activityText";
import { queryKeys } from "../../lib/queryKeys";

export function EpisodeWatchDialog({
  entryId,
  episode,
  error,
  loading,
  mediaId,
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
  mediaId: number;
  onClose: () => void;
  onDeleted: (watchId: number) => void;
  onSaved: (watch: EpisodeWatch) => void;
  preferences: UserPreferences;
  seasonNumber: number;
  watches: EpisodeWatch[];
}) {
  const queryClient = useQueryClient();
  const [watchedAt, setWatchedAt] = useState(() => dateTimeLocalValue(new Date()));
  const [deletingWatch, setDeletingWatch] = useState<EpisodeWatch | null>(null);
  const refreshTracking = () => {
    void invalidateTrackingQueries(queryClient, mediaId);
  };
  const createMutation = useMutation({
    mutationFn: (value: string) => createEpisodeWatch(entryId, seasonNumber, episode.number!, episode.id, new Date(value).toISOString()),
    onSuccess: (watch) => {
      onSaved(watch);
      setWatchedAt(dateTimeLocalValue(new Date()));
      refreshTracking();
    }
  });
  const deleteMutation = useMutation({
    mutationFn: (watchId: number) => deleteEpisodeWatch(watchId),
    onSuccess: (_, watchId) => {
      onDeleted(watchId);
      refreshTracking();
      setDeletingWatch(null);
    }
  });
  const mutationError = createMutation.error?.message;
  const sortedWatches = [...watches].sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);
  const cancelDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.reset();
    setDeletingWatch(null);
  };

  if (deletingWatch) {
    return (
      <DialogFrame className="destructiveActionDialog" title="시청 기록 삭제" onClose={onClose}>
        <DestructiveActionConfirm
                    confirmLabel="시청 기록 삭제"
                    subject={episode.title}
                    description={<>{formatEpisodeWatchTime(deletingWatch, preferences)} 시청 기록을 삭제합니다. 시즌 진행도가 다시 계산됩니다.</>}
          error={deleteMutation.error?.message}
          loading={deleteMutation.isPending}
          loadingLabel="시청 기록 삭제 중"
          onCancel={cancelDelete}
          onConfirm={() => deleteMutation.mutate(deletingWatch.id)}
        />
      </DialogFrame>
    );
  }
  return (
    <DialogFrame className="episodeWatchDialog" title="에피소드 추적" onClose={onClose}>
      <div className="episodeWatchMediaSummary">
        {episode.image_url ? <img alt="" src={episode.image_url} /> : <span className="episodeWatchImagePlaceholder">E{episode.number}</span>}
        <div>
          <OverflowText as="strong" tooltip={episode.title}>{episode.title}</OverflowText>
          <span>시즌 {seasonNumber} · 에피소드 {episode.number}</span>
          <em>시청 {watches.length}회</em>
        </div>
      </div>

      {loading && <Notice state="loading">시청 기록을 불러오는 중입니다</Notice>}
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !error && !sortedWatches.length && <p className="episodeWatchEmpty">시청 시각을 선택해 첫 기록을 추가해 보세요.</p>}
      {!!sortedWatches.length && (
        <section className="episodeWatchSection episodeWatchHistorySection">
        <div className="episodeWatchSectionHeading">
          <h3>시청 기록</h3>
          <span>{sortedWatches.length}회</span>
        </div>
        <ol className="episodeWatchHistoryList">
          {sortedWatches.map((watch) => (
              <li key={watch.id}>
                <div className="episodeWatchHistoryInfo">
                  <strong>{formatEpisodeWatchTime(watch, preferences)}</strong>
                  <span>{watch.playthrough > 1 ? `${watch.playthrough}회차 기록` : "첫 회차 기록"}</span>
                </div>
                <div className="episodeWatchHistoryActions">
                  <IconButton disabled={!!deletingWatch || createMutation.isPending} label="시청 기록 삭제" onClick={() => { deleteMutation.reset(); setDeletingWatch(watch); }} title="시청 기록 삭제"><FontAwesomeIcon icon={faTrashCan} /></IconButton>
                </div>
              </li>
          ))}
        </ol>
        </section>
      )}

      <form
        className="episodeWatchAddForm episodeWatchSection"
        onSubmit={(event) => {
          event.preventDefault();
          if (!deletingWatch && !createMutation.isPending) createMutation.mutate(watchedAt);
        }}
      >
        <div className="episodeWatchSectionHeading"><h3>새 시청 기록</h3></div>
        <div className="episodeWatchAddControls">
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
    <div className="episodeWatchDateTimeFields">
      <label className="episodeWatchDateField"><span>날짜</span><input required type="date" value={date} onChange={(event) => setParts(event.target.value, hour24, minute)} /></label>
      <label className="episodeWatchTimeField">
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

export function episodeWatchTimestamp(watch: EpisodeWatch) {
  return watch.watched_at_unknown || !watch.watched_at ? Number.NEGATIVE_INFINITY : dateTime(watch.watched_at);
}

export function formatEpisodeWatchTime(watch: EpisodeWatch, preferences: UserPreferences) {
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
  item: LibraryItem;
  loading: boolean;
  preferences: UserPreferences;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [deletingEvent, setDeletingEvent] = useState<TrackingEvent | null>(null);
  const deleteMutation = useMutation({
    mutationFn: (eventId: number) => deleteTrackingEvent(eventId),
    onSuccess: (_, eventId) => {
      queryClient.setQueryData<TrackingEvent[]>(queryKeys.library.events(item.media_id), (current) => current?.filter((event) => event.id !== eventId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.statsActivity });
      void queryClient.invalidateQueries({ queryKey: queryKeys.timeline });
      setDeletingEvent(null);
    }
  });
  const cancelDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.reset();
    setDeletingEvent(null);
  };
  if (deletingEvent) {
    return (
      <DialogFrame className="destructiveActionDialog" title="활동 기록 삭제" onClose={onClose}>
        <DestructiveActionConfirm
                    confirmLabel="활동 기록 삭제"
                    subject={activityEventText(deletingEvent, item)}
                    description="이 활동을 히스토리에서 삭제합니다. 현재 상태와 진행도는 유지됩니다."
                    error={deleteMutation.error?.message}
                    loading={deleteMutation.isPending}
                    loadingLabel="활동 기록 삭제 중"
                    onCancel={cancelDelete}
                    onConfirm={() => deleteMutation.mutate(deletingEvent.id)}
                  />
      </DialogFrame>
    );
  }
  return (
    <DialogFrame className="activityHistoryDialog" title="활동 히스토리" onClose={onClose}>
      {loading && <Notice state="loading">활동을 불러오는 중입니다</Notice>}
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !error && !events.length && <Notice>아직 기록된 활동이 없습니다</Notice>}
      {!!events.length && (
        <ol className="activityHistoryList">
          {events.map((event) => (
            <li key={event.id}>
              <div>
                <strong>{activityEventText(event, item)}</strong>
                <span>{item.media_type !== "game" && item.media_type !== "boardgame" && event.playthrough > 1 ? `${event.playthrough}회차 · ` : ""}{formatActivityTime(event.occurred_at, preferences)}</span>
              </div>
              <IconButton

                disabled={!!deletingEvent}
                label={`${activityEventText(event, item)} 삭제`}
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
