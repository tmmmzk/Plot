import type { ArtworkFocus } from "../lib/artwork";
import type { AddLibraryPayload, AddLibraryResult, AddLibrarySeed, EpisodeWatch, ItemChange, LibraryClassification, LibraryStructuresResponse, LibrarySummary, MediaItem, MediaStructure, TrackingChange, TrackingEvent, TrackingInput, TrackingRecord } from "../types/library";
import type { SearchResult } from "../types/media";
import { apiFetch } from "./client";

const libraryStructuresBatchSize = 100;
export function listLibrary(signal?: AbortSignal): Promise<LibrarySummary[]> { return apiFetch("/api/media/library", { signal }); }
export function listLibraryRows(mediaId: number): Promise<LibrarySummary[]> { return apiFetch(`/api/media/library?media_id=${mediaId}`); }
export function getMediaItem(mediaId: number, signal?: AbortSignal): Promise<MediaItem> { return apiFetch(`/api/media/items/${mediaId}`, { signal }); }
export function listMediaTrackings(mediaId: number, signal?: AbortSignal): Promise<TrackingRecord[]> { return apiFetch(`/api/media/items/${mediaId}/trackings`, { signal }); }
export function listMediaEvents(mediaId: number, limit = 100, signal?: AbortSignal): Promise<TrackingEvent[]> { return apiFetch(`/api/media/items/${mediaId}/events?limit=${limit}`, { signal }); }
export function deleteTrackingEvent(eventId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/media/events/${eventId}`, { method: "DELETE" }); }
export function getItemStructure(mediaId: number, group = "", signal?: AbortSignal): Promise<MediaStructure> {
  const params = new URLSearchParams(); if (group) params.set("group", group);
  const suffix = params.size ? `?${params.toString()}` : "";
  return apiFetch(`/api/media/items/${mediaId}/structure${suffix}`, { signal });
}
export async function getLibraryStructures(entryIds: number[], signal?: AbortSignal): Promise<LibraryStructuresResponse> {
  const results: LibraryStructuresResponse["results"] = [];
  for (let offset = 0; offset < entryIds.length; offset += libraryStructuresBatchSize) {
    const params = new URLSearchParams({ entry_ids: entryIds.slice(offset, offset + libraryStructuresBatchSize).join(",") });
    const response = await apiFetch<LibraryStructuresResponse>(`/api/media/library/structures?${params.toString()}`, { signal });
    results.push(...response.results);
  }
  return { results };
}
export function listEpisodeWatches(mediaId: number, seasonNumber: number, signal?: AbortSignal): Promise<EpisodeWatch[]> { return apiFetch(`/api/media/items/${mediaId}/seasons/${seasonNumber}/episode-watches`, { signal }); }
export function createEpisodeWatch(entryId: number, seasonNumber: number, episodeNumber: number, providerEpisodeId: string, watchedAt: string): Promise<EpisodeWatch> {
  return apiFetch(`/api/media/library/${entryId}/seasons/${seasonNumber}/episode-watches`, {
    method: "POST", body: JSON.stringify({ episode_number: episodeNumber, provider_episode_id: providerEpisodeId, watched_at: watchedAt })
  });
}
export function updateEpisodeWatch(watchId: number, watchedAt: string | null): Promise<EpisodeWatch> { return apiFetch(`/api/media/episode-watches/${watchId}`, { method: "PATCH", body: JSON.stringify({ watched_at: watchedAt, watched_at_unknown: watchedAt === null }) }); }
export function deleteEpisodeWatch(watchId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/media/episode-watches/${watchId}`, { method: "DELETE" }); }
export function refreshMediaItem(mediaId: number): Promise<ItemChange> { return apiFetch(`/api/media/items/${mediaId}/refresh`, { method: "POST" }); }
export function updateItemCategory(mediaId: number, category: LibraryClassification["override"]): Promise<ItemChange> { return apiFetch(`/api/media/items/${mediaId}`, { method: "PATCH", body: JSON.stringify({ library_category_override: category }) }); }
export function uploadItemArtwork(mediaId: number, kind: "poster" | "backdrop", file: File, focus?: ArtworkFocus): Promise<ItemChange> {
  const body = new FormData(); body.append("file", file);
  if (kind === "backdrop" && focus) { body.append("focus_x", String(focus.x)); body.append("focus_y", String(focus.y)); }
  return apiFetch(`/api/media/items/${mediaId}/artwork/${kind}`, { method: "POST", body });
}
export function updateItemBackdropFocus(mediaId: number, focus: ArtworkFocus): Promise<ItemChange> { return apiFetch(`/api/media/items/${mediaId}/artwork/backdrop/focus`, { method: "PATCH", body: JSON.stringify(focus) }); }
export function deleteItemArtwork(mediaId: number, kind: "poster" | "backdrop"): Promise<ItemChange> { return apiFetch(`/api/media/items/${mediaId}/artwork/${kind}`, { method: "DELETE" }); }
export function addToLibrary(payload: AddLibraryPayload): Promise<AddLibraryResult> { return apiFetch("/api/media/library", { method: "POST", body: JSON.stringify(payload) }); }
// A record's requests answer with every record of its work and their library rows.
export function createPlaythrough(entryId: number, input: TrackingInput): Promise<TrackingChange> { return apiFetch(`/api/media/trackings/${entryId}/playthroughs`, { method: "POST", body: JSON.stringify(input) }); }
export function createSeasonTracking(parentId: number, seasonNumber: number, input: TrackingInput): Promise<TrackingChange> { return apiFetch(`/api/media/trackings/${parentId}/seasons/${seasonNumber}`, { method: "POST", body: JSON.stringify(input) }); }
export function updateTracking(entryId: number, input: TrackingInput): Promise<TrackingChange> { return apiFetch(`/api/media/trackings/${entryId}`, { method: "PATCH", body: JSON.stringify(input) }); }
export function deleteTracking(entryId: number): Promise<TrackingChange> { return apiFetch(`/api/media/trackings/${entryId}`, { method: "DELETE" }); }
export function adjustTrackingProgress(entryId: number, delta: -1 | 1): Promise<TrackingChange> { return apiFetch(`/api/media/trackings/${entryId}/progress`, { method: "POST", body: JSON.stringify({ delta }) }); }

// The server fetches a new work's facts by its ID; the search result only seeds the title and images.
export function additionSeed(result: SearchResult): AddLibrarySeed {
  const { provider_key, provider_id, media_type, title, subtitle, year, poster_url, external_url } = result;
  return { provider_key, provider_id, media_type, title, subtitle, year, poster_url, external_url };
}
