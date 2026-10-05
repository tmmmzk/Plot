import type { ArtworkFocus } from "../lib/artwork";
import type { AddLibraryPayload, AddLibrarySeed, EpisodeWatch, LibraryItem, LibraryStructuresResponse, LibrarySummary, MediaStructure, TrackingEvent, TrackingPatch } from "../types/library";
import type { SearchResult } from "../types/media";
import { apiFetch } from "./client";

const libraryStructuresBatchSize = 100;
export function listLibrary(signal?: AbortSignal): Promise<LibrarySummary[]> { return apiFetch("/api/media/library", { signal }); }
export function getLibraryItem(entryId: number, signal?: AbortSignal): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}`, { signal }); }
export function listMediaTrackings(mediaId: number, signal?: AbortSignal): Promise<LibraryItem[]> { return apiFetch(`/api/media/items/${mediaId}/trackings`, { signal }); }
export function listMediaEvents(mediaId: number, limit = 100, signal?: AbortSignal): Promise<TrackingEvent[]> { return apiFetch(`/api/media/items/${mediaId}/events?limit=${limit}`, { signal }); }
export function deleteTrackingEvent(eventId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/media/events/${eventId}`, { method: "DELETE" }); }
export function getLibraryStructure(entryId: number, group = "", signal?: AbortSignal): Promise<MediaStructure> {
  const params = new URLSearchParams(); if (group) params.set("group", group);
  const suffix = params.size ? `?${params.toString()}` : "";
  return apiFetch(`/api/media/library/${entryId}/structure${suffix}`, { signal });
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
export function listEpisodeWatches(entryId: number, seasonNumber: number, signal?: AbortSignal): Promise<EpisodeWatch[]> { return apiFetch(`/api/media/library/${entryId}/seasons/${seasonNumber}/episode-watches`, { signal }); }
export function createEpisodeWatch(entryId: number, seasonNumber: number, episodeNumber: number, providerEpisodeId: string, watchedAt: string): Promise<EpisodeWatch> {
  return apiFetch(`/api/media/library/${entryId}/seasons/${seasonNumber}/episode-watches`, {
    method: "POST", body: JSON.stringify({ episode_number: episodeNumber, provider_episode_id: providerEpisodeId, watched_at: watchedAt })
  });
}
export function updateEpisodeWatch(watchId: number, watchedAt: string | null): Promise<EpisodeWatch> { return apiFetch(`/api/media/episode-watches/${watchId}`, { method: "PATCH", body: JSON.stringify({ watched_at: watchedAt, watched_at_unknown: watchedAt === null }) }); }
export function deleteEpisodeWatch(watchId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/media/episode-watches/${watchId}`, { method: "DELETE" }); }
export function refreshLibraryItem(entryId: number): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}/refresh`, { method: "POST" }); }
export function uploadLibraryArtwork(entryId: number, kind: "poster" | "backdrop", file: File, focus?: ArtworkFocus): Promise<LibraryItem> {
  const body = new FormData(); body.append("file", file);
  if (kind === "backdrop" && focus) { body.append("focus_x", String(focus.x)); body.append("focus_y", String(focus.y)); }
  return apiFetch(`/api/media/library/${entryId}/artwork/${kind}`, { method: "POST", body });
}
export function updateLibraryBackdropFocus(entryId: number, focus: ArtworkFocus): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}/artwork/backdrop/focus`, { method: "PATCH", body: JSON.stringify(focus) }); }
export function deleteLibraryArtwork(entryId: number, kind: "poster" | "backdrop"): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}/artwork/${kind}`, { method: "DELETE" }); }
export function addToLibrary(payload: AddLibraryPayload): Promise<LibraryItem> { return apiFetch("/api/media/library", { method: "POST", body: JSON.stringify(payload) }); }
export function createLibraryTracking(entryId: number, patch: TrackingPatch): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}/trackings`, { method: "POST", body: JSON.stringify(patch) }); }
export function createTVSeasonTracking(entryId: number, seasonNumber: number, patch: TrackingPatch): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}/seasons/${seasonNumber}/trackings`, { method: "POST", body: JSON.stringify(patch) }); }
export function createMediaTracking(mediaId: number, patch: TrackingPatch): Promise<LibraryItem> { return apiFetch(`/api/media/items/${mediaId}/trackings`, { method: "POST", body: JSON.stringify(patch) }); }
export function updateLibraryItem(entryId: number, patch: TrackingPatch): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}`, { method: "PATCH", body: JSON.stringify(patch) }); }
export function deleteLibraryItem(entryId: number): Promise<{ ok: boolean; deleted_entry_ids: number[] }> { return apiFetch(`/api/media/library/${entryId}`, { method: "DELETE" }); }
export function adjustLibraryProgress(entryId: number, delta: -1 | 1): Promise<LibraryItem> { return apiFetch(`/api/media/library/${entryId}/progress`, { method: "POST", body: JSON.stringify({ delta }) }); }

// The server fetches a new work's facts by its ID; the search result only seeds the title and images.
export function additionSeed(result: SearchResult): AddLibrarySeed {
  const { provider_key, provider_id, media_type, title, subtitle, year, poster_url, external_url, total } = result;
  return { provider_key, provider_id, media_type, title, subtitle, year, poster_url, external_url, total };
}
