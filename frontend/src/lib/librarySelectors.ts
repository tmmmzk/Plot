import type { EpisodeWatch, LibraryRecord, TrackingRecord } from "../types/library";
import type { BuiltinHomeSection, UserPreferences } from "../types/preferences";
import { dateTime, formatDate, formatHours } from "./format";
import { getStatusLabel, mediaTypes, progressUnits } from "./mediaDefinitions";
import { isNextReleaseAhead } from "./nextRelease";
import type { ItemSummary, MediaType, ProgressUnit } from "../types/media";

// The library row of a work another screen points at, matched by its provider identity.
export function findCatalogEntry(work: Pick<ItemSummary, "source" | "media_type">, library: LibraryRecord[]) {
  return library.find(
    (row) => row.item.source.provider === work.source.provider
      && row.item.source.id === work.source.id
      && row.item.media_type === work.media_type
  );
}
// The next episode a record shows while it waits for it, planned or in progress. A cached row can still name one
// that is already out.
export function getNextRelease(row: LibraryRecord) {
  const nextRelease = row.status === "in_progress" || row.status === "planned" ? row.item.next_release : null;
  return nextRelease && isNextReleaseAhead(nextRelease) ? nextRelease : null;
}
export function getMediaCounts(library: LibraryRecord[]) {
  return mediaTypes.reduce<Record<string, number>>((counts, type) => {
    counts[type.value] = library.filter((row) => row.item.classification.effective === type.value).length;
    return counts;
  }, {});
}
export function getHomeSectionItems(library: LibraryRecord[], section: BuiltinHomeSection) {
  const byUpdated = (items: LibraryRecord[]) => [...items].sort((a, b) => dateTime(b.updated_at) - dateTime(a.updated_at));
  if (["in_progress", "planned", "completed"].includes(section.key)) return byUpdated(library.filter((item) => item.status === section.key));
  if (section.key === "recent") return byUpdated(library);
  if (section.key === "highly_rated") return [...library].filter((item) => item.last_score !== null).sort((a, b) => (b.last_score ?? 0) - (a.last_score ?? 0) || dateTime(b.updated_at) - dateTime(a.updated_at));
  return byUpdated(library.filter((row) => row.item.classification.effective === section.key));
}
// Keeps a work's cards together, its seasons and playthroughs in order, among works a sort leaves tied.
export function compareWorkSeasons(a: LibraryRecord, b: LibraryRecord) {
  return a.item.id - b.item.id || (a.scope.season_number ?? 0) - (b.scope.season_number ?? 0) || a.scope.playthrough - b.scope.playthrough;
}
// Each work's latest playthrough, a TV season's its own.
export function getLatestEntries(entries: LibraryRecord[]) {
  const latest = new Map<string, LibraryRecord>();
  for (const entry of entries) {
    const key = `${entry.item.id}:${entry.scope.season_number}`;
    const current = latest.get(key);
    if (!current || entry.scope.playthrough > current.scope.playthrough || entry.scope.playthrough === current.scope.playthrough && (dateTime(entry.updated_at) > dateTime(current.updated_at) || entry.updated_at === current.updated_at && entry.id > current.id)) latest.set(key, entry);
  }
  return [...latest.values()];
}
// The playthrough a record shows. A TV series has one: only its seasons are watched again, which their screen shows.
export function getTrackingNumber(entry: LibraryRecord) { return entry.scope.playthrough; }
export function getTrackingNumbers(entries: LibraryRecord[]) { const numbers = new Map<number, number>(); entries.forEach((entry) => numbers.set(entry.id, getTrackingNumber(entry))); return numbers; }
export function getPosterDate(item: LibraryRecord, preferences: UserPreferences) {
  const { started, finished } = item.dates;
  if (item.status === "completed") return finished?.unknown ? "" : formatDate(finished?.date ?? item.updated_at, preferences);
  if (item.status === "in_progress") return started?.unknown ? "" : formatDate(started?.date ?? item.updated_at, preferences);
  if (started?.unknown || finished?.unknown) return "";
  return formatDate(started?.date ?? item.created_at, preferences);
}
const progressUnitLabels: Record<ProgressUnit, string> = { item: "회", episode: "에피소드", chapter: "챕터", hour: "시간", page: "페이지" };
export function getProgressUnit(work: { media_type: string; progress_unit?: ProgressUnit }) {
  return progressUnitLabels[work.progress_unit || progressUnits[work.media_type as MediaType] || "item"];
}
export function getRowProgressUnit(row: LibraryRecord) { return getProgressUnit({ media_type: row.item.media_type, progress_unit: row.progress.unit }); }
export function getSeasonLabel(seasonNumber: number) { return seasonNumber === 0 ? "스페셜" : `시즌 ${seasonNumber}`; }
// The season a card stands for; none on the card of a work or a series.
export function getRowSeasonLabel({ scope }: LibraryRecord) { return scope.season_number === null ? null : getSeasonLabel(scope.season_number); }
// A season's own poster where it has one.
export function getRowPoster(row: LibraryRecord) { return row.scope.season?.poster_url || row.item.images.poster.url; }
export function getProgressText(row: LibraryRecord) {
  const unit = getRowProgressUnit(row); const { value, total } = row.progress;
  if (row.item.media_type === "game" && total === null) return formatHours(value);
  return total !== null ? `${unit} ${value} / ${total}` : `${unit} ${value}`;
}
export function getRecordProgressText({ progress }: TrackingRecord) { const unit = progressUnitLabels[progress.unit]; return progress.total !== null ? `${unit} ${progress.value} / ${progress.total}` : `${unit} ${progress.value}`; }
export function getSeasonTrackingSummary(record: TrackingRecord) { const status = getStatusLabel(record.status); return record.status === "planned" || record.status === "completed" || record.progress.value <= 0 ? status : `${status} · ${getRecordProgressText(record)}`; }
export function getShortProgress(item: LibraryRecord, { includeStatus = true }: { includeStatus?: boolean } = {}) {
  const status = getStatusLabel(item.status); if (item.status === "planned" || item.status === "completed" || item.progress.value <= 0) return includeStatus ? status : "";
  const progress = getProgressText(item); return item.status === "paused" || item.status === "dropped" ? includeStatus ? `${status} · ${progress}` : progress : progress;
}
export function getPosterSummaryText(item: LibraryRecord, trackingNumber?: number, { includeScore = true, includeStatus = true }: { includeScore?: boolean; includeStatus?: boolean } = {}) {
  const parts: string[] = [];
  const mediaType = item.item.media_type;
  if (mediaType !== "game" && trackingNumber && trackingNumber > 1) parts.push(`${trackingNumber}회차`);
  const progress = getShortProgress(item, { includeStatus }); if (progress) parts.push(progress);
  if (item.status === "completed" && mediaType === "game" && item.progress.value > 0) parts.push(formatHours(item.progress.value));
  if (includeScore && item.last_score !== null) parts.push(`${item.last_score}점`); return parts.join(" · ");
}
/** What a record of the kind is called: read, played, or watched. The detail screen names its records and their buttons by it. */
export function getRecordSectionLabel(mediaType: string) { if (mediaType === "book" || mediaType === "manga") return "독서 기록"; if (mediaType === "game") return "플레이 기록"; return "시청 기록"; }
export function getProgressPercent(item: Pick<LibraryRecord, "progress" | "status">) { const { value, total } = item.progress; if (!total) return item.status === "completed" ? 100 : 0; return Math.min(Math.max(value / total * 100, 0), 100); }
export function sortRecords(records: TrackingRecord[]) { return [...records].sort((a, b) => b.scope.playthrough - a.scope.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at) || dateTime(b.created_at) - dateTime(a.created_at) || b.id - a.id); }
export function episodeWatchTimestamp(watch: EpisodeWatch) {
  return watch.watched_at_unknown || !watch.watched_at ? Number.NEGATIVE_INFINITY : dateTime(watch.watched_at);
}
// Latest watch first; a watch without a time goes last.
export function sortEpisodeWatches(watches: EpisodeWatch[]) {
  return [...watches].sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);
}
