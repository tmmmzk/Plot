import type { EpisodeWatch, LibrarySummary, TrackingRecord } from "../types/library";
import type { HomeSectionPreference, UserPreferences } from "../types/preferences";
import { dateTime, formatDate, formatHours } from "./format";
import { getStatusLabel, mediaTypes, progressUnits } from "./mediaDefinitions";
import type { ItemSummary, MediaType, ProgressUnit } from "../types/media";

// The library row of a work another screen points at, matched by its provider identity.
export function findCatalogEntry(work: Pick<ItemSummary, "source" | "media_type">, library: LibrarySummary[]) {
  return library.find(
    (item) => item.provider === work.source.provider
      && item.provider_id === work.source.id
      && item.media_type === work.media_type
  );
}
export function getMediaCounts(library: LibrarySummary[]) {
  return mediaTypes.reduce<Record<string, number>>((counts, type) => {
    counts[type.value] = library.filter((item) => item.classification.effective === type.value).length;
    return counts;
  }, {});
}
export function getHomeSectionItems(library: LibrarySummary[], section: HomeSectionPreference) {
  const byUpdated = (items: LibrarySummary[]) => [...items].sort((a, b) => dateTime(b.updated_at) - dateTime(a.updated_at));
  if (["in_progress", "planned", "completed"].includes(section.key)) return byUpdated(library.filter((item) => item.status === section.key));
  if (section.key === "recent") return byUpdated(library);
  if (section.key === "highly_rated") return [...library].filter((item) => item.score !== null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || dateTime(b.updated_at) - dateTime(a.updated_at));
  return byUpdated(library.filter((item) => item.classification.effective === section.key));
}
export function getLatestEntriesByMedia(entries: LibrarySummary[]) {
  const latestByMedia = new Map<number, LibrarySummary>();
  for (const entry of entries) {
    const current = latestByMedia.get(entry.media_id);
    if (!current || entry.playthrough > current.playthrough || entry.playthrough === current.playthrough && (dateTime(entry.updated_at) > dateTime(current.updated_at) || entry.updated_at === current.updated_at && entry.id > current.id)) latestByMedia.set(entry.media_id, entry);
  }
  return [...latestByMedia.values()];
}
export function getTrackingNumbers(entries: LibrarySummary[]) { const numbers = new Map<number, number>(); entries.forEach((entry) => numbers.set(entry.id, entry.tracking_scope.kind === "season_summary" ? entry.tracking_scope.playthrough : entry.playthrough)); return numbers; }
export function getPosterDate(item: LibrarySummary, preferences: UserPreferences) {
  if (item.status === "completed") return item.finished_on_unknown ? "" : formatDate(item.finished_on ?? item.updated_at, preferences);
  if (item.status === "in_progress") return item.started_on_unknown ? "" : formatDate(item.started_on ?? item.updated_at, preferences);
  if (item.started_on_unknown || item.finished_on_unknown) return "";
  return formatDate(item.started_on ?? item.created_at, preferences);
}
const progressUnitLabels: Record<ProgressUnit, string> = { item: "회", episode: "에피소드", chapter: "챕터", issue: "권", hour: "시간", page: "페이지", play: "회" };
export function getProgressUnit(item: Pick<LibrarySummary, "media_type" | "progress_unit">) {
  return progressUnitLabels[item.progress_unit || progressUnits[item.media_type as MediaType] || "item"];
}
export function getProgressText(item: LibrarySummary) { const unit = getProgressUnit(item); if (item.media_type === "game" && item.total === null) return formatHours(item.progress); return item.total !== null ? `${unit} ${item.progress} / ${item.total}` : `${unit} ${item.progress}`; }
export function getRecordProgressText({ progress }: TrackingRecord) { const unit = progressUnitLabels[progress.unit]; return progress.total !== null ? `${unit} ${progress.value} / ${progress.total}` : `${unit} ${progress.value}`; }
export function getSeasonTrackingSummary(record: TrackingRecord) { const status = getStatusLabel(record.status); return record.status === "planned" || record.status === "completed" || record.progress.value <= 0 ? status : `${status} · ${getRecordProgressText(record)}`; }
export function getShortProgress(item: LibrarySummary, { includeStatus = true }: { includeStatus?: boolean } = {}) {
  const status = getStatusLabel(item.status); if (item.status === "planned" || item.status === "completed" || item.progress <= 0) return includeStatus ? status : "";
  const progress = getProgressText(item); return item.status === "paused" || item.status === "dropped" ? includeStatus ? `${status} · ${progress}` : progress : progress;
}
export function getPosterSummaryText(item: LibrarySummary, trackingNumber?: number, { includeScore = true, includeStatus = true }: { includeScore?: boolean; includeStatus?: boolean } = {}) {
  const parts: string[] = [];
  if (item.tracking_scope.kind === "season_summary") parts.push(`시즌 ${item.tracking_scope.season_number}`);
  if (item.media_type !== "game" && item.media_type !== "boardgame" && trackingNumber && trackingNumber > 1) parts.push(`${trackingNumber}회차`);
  const progress = getShortProgress(item, { includeStatus }); if (progress) parts.push(progress);
  if (item.status === "completed" && item.media_type === "game" && item.progress > 0) parts.push(formatHours(item.progress));
  if (includeScore && item.score !== null) parts.push(`${item.score}점`); return parts.join(" · ");
}
/** What a record of the kind is called: read, played, or watched. The detail screen names its records and their buttons by it. */
export function getRecordSectionLabel(mediaType: string) { if (mediaType === "book" || mediaType === "manga" || mediaType === "comic") return "독서 기록"; if (mediaType === "game" || mediaType === "boardgame") return "플레이 기록"; return "시청 기록"; }
export function getProgressPercent(item: LibrarySummary) { if (!item.total) return item.status === "completed" ? 100 : 0; return Math.min(Math.max(item.progress / item.total * 100, 0), 100); }
export function sortRecords(records: TrackingRecord[]) { return [...records].sort((a, b) => b.scope.playthrough - a.scope.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at) || dateTime(b.created_at) - dateTime(a.created_at) || b.id - a.id); }
export function episodeWatchTimestamp(watch: EpisodeWatch) {
  return watch.watched_at_unknown || !watch.watched_at ? Number.NEGATIVE_INFINITY : dateTime(watch.watched_at);
}
// Latest watch first; a watch without a time goes last.
export function sortEpisodeWatches(watches: EpisodeWatch[]) {
  return [...watches].sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);
}
