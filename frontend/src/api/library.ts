import type { ArtworkFocus } from "../lib/artwork";
import type { AddLibraryPayload, AddLibraryResult, AddLibrarySeed, EpisodeWatch, EpisodeWatchChange, HomeSection, ItemChange, LibraryClassification, LibraryCount, LibraryPage, LibraryRecord, MediaItem, MediaStructure, ShelfFill, TrackingChange, TrackingEvent, TrackingInput, TrackingRecord } from "../types/library";
import type { CatalogCredits, CreditCollection, CreditPage, MediaCategory, SearchResult } from "../types/media";
import type { BuiltinHomeSection, UserPreferences } from "../types/preferences";
import type { TrackingStatus } from "../lib/mediaDefinitions";
import { apiFetch } from "./client";

/** The longest title search the library list takes. */
export const LIBRARY_SEARCH_MAX_LENGTH = 300;

/** What a library screen shows, as the server pages it. */
export type LibraryView = {
  category: MediaCategory;
  sort: UserPreferences["library_sort"];
  grouping: UserPreferences["library_grouping"];
  duplicates: UserPreferences["duplicate_display"];
  locale: UserPreferences["locale"];
  /** A title search, without the spaces around it; empty for the whole category. */
  query: string;
};

export function listLibrary(signal?: AbortSignal): Promise<LibraryRecord[]> { return apiFetch("/api/media/library", { signal }); }
export function listLibraryRows(mediaId: number): Promise<LibraryRecord[]> { return apiFetch(`/api/media/library?media_id=${mediaId}`); }
export function getLibraryPage({ category, sort, grouping, duplicates, locale, query }: LibraryView, offset: number, signal?: AbortSignal): Promise<LibraryPage> {
  // The language goes along too: a page cut in another language's order would leave titles out between pages.
  const params = new URLSearchParams({ category, sort, grouping, duplicates, locale, offset: String(offset) });
  if (query) params.set("q", query);
  return apiFetch(`/api/media/library/page?${params.toString()}`, { signal });
}
/** The library's works, each its latest playthrough, by title: what a picker of library works looks through. */
export function getLibraryWorksPage(query: string, locale: UserPreferences["locale"], offset: number, signal?: AbortSignal): Promise<LibraryPage> {
  const params = new URLSearchParams({ unit: "works", sort: "title", grouping: "none", duplicates: "latest", locale, offset: String(offset) });
  if (query) params.set("q", query);
  return apiFetch(`/api/media/library/page?${params.toString()}`, { signal });
}
/** A collage shelf group: the library's works of one status or one category. */
export type ShelfGroupFilter = { status: TrackingStatus } | { category: MediaCategory };
export type ShelfSort = "score" | "recent";
/** A shelf group's page of works, each its latest playthrough; the first page says how many there are in all. */
export const SHELF_PAGE_SIZE = 30;
export function getShelfPage(
  group: ShelfGroupFilter, sort: ShelfSort, query: string, locale: UserPreferences["locale"], offset: number, signal?: AbortSignal
): Promise<LibraryPage> {
  const params = new URLSearchParams({
    unit: "works", sort, grouping: "none", duplicates: "latest", locale, offset: String(offset), limit: String(SHELF_PAGE_SIZE)
  });
  if ("status" in group) params.set("status", group.status);
  else params.set("category", group.category);
  if (query) params.set("q", query);
  if (!offset) params.set("with_total", "true");
  return apiFetch(`/api/media/library/page?${params.toString()}`, { signal });
}
/** A shelf group's works not on the board yet, as many as `limit` empty cells take, and how many there are in all. */
export function fillFromShelf(
  group: ShelfGroupFilter, sort: ShelfSort, query: string, locale: UserPreferences["locale"], placed: string[], limit: number
): Promise<ShelfFill> {
  return apiFetch("/api/media/library/shelf-fill", { method: "POST", body: JSON.stringify({ ...group, sort, q: query, locale, placed, limit }) });
}
export function getLibraryCounts(signal?: AbortSignal): Promise<Record<string, LibraryCount>> { return apiFetch("/api/media/library/counts", { signal }); }
/** The first cards of each built-in section the home draws, in its order; a list's section reads the list. */
export function getLibraryHome(sections: BuiltinHomeSection[], signal?: AbortSignal): Promise<HomeSection[]> {
  const params = new URLSearchParams(sections.map(({ key, limit }) => ["section", `${key}:${limit}`]));
  return apiFetch(`/api/media/library/home?${params.toString()}`, { signal });
}
/** What names a work's record on the detail and season screens: the work's address, a season's address, which only a TV
 * work answers to, or an old link's record ID. */
export type LibraryAddress = { category: string; slug: string; season: boolean } | { entryId: number };
/** The record an address opens on; a 404 when the library has no work there. */
export function getLibraryRecordAt(address: LibraryAddress, signal?: AbortSignal): Promise<LibraryRecord> {
  if ("entryId" in address) return apiFetch(`/api/media/library/entry/${address.entryId}`, { signal });
  const params = new URLSearchParams({ category: address.category, slug: address.slug, season: String(address.season) });
  return apiFetch(`/api/media/library/address?${params.toString()}`, { signal });
}
/** The user's record of a provider's work, its latest playthrough, or null when the work is not in the library. */
export function lookupLibraryRecord(work: Pick<SearchResult, "source" | "media_type">, signal?: AbortSignal): Promise<LibraryRecord | null> {
  const params = new URLSearchParams({ provider: work.source.provider, provider_id: work.source.id, media_type: work.media_type });
  return apiFetch(`/api/media/library/lookup?${params.toString()}`, { signal });
}
export function getMediaItem(mediaId: number, signal?: AbortSignal): Promise<MediaItem> { return apiFetch(`/api/media/items/${mediaId}`, { signal }); }
export function listMediaTrackings(mediaId: number, signal?: AbortSignal): Promise<TrackingRecord[]> { return apiFetch(`/api/media/items/${mediaId}/trackings`, { signal }); }
export function listMediaEvents(mediaId: number, limit = 100, signal?: AbortSignal): Promise<TrackingEvent[]> { return apiFetch(`/api/media/items/${mediaId}/events?limit=${limit}`, { signal }); }
export function deleteTrackingEvent(eventId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/media/events/${eventId}`, { method: "DELETE" }); }
export function getItemStructure(mediaId: number, group = "", signal?: AbortSignal): Promise<MediaStructure> {
  const params = new URLSearchParams(); if (group) params.set("group", group);
  const suffix = params.size ? `?${params.toString()}` : "";
  return apiFetch(`/api/media/items/${mediaId}/structure${suffix}`, { signal });
}
// A group's own cast preview: a TV season's.
export function getItemGroupCredits(mediaId: number, group: string, signal?: AbortSignal): Promise<CatalogCredits> {
  return apiFetch(`/api/media/items/${mediaId}/credits/group?${new URLSearchParams({ group }).toString()}`, { signal });
}
// With a group (a TV season), that season's own cast.
export function getItemCredits(mediaId: number, collection: CreditCollection, cursor: string, query: string, signal?: AbortSignal, group = ""): Promise<CreditPage> {
  const params = new URLSearchParams(); if (cursor) params.set("cursor", cursor); if (query) params.set("query", query); if (group) params.set("group", group);
  const suffix = params.size ? `?${params.toString()}` : "";
  return apiFetch(`/api/media/items/${mediaId}/credits/${collection}${suffix}`, { signal });
}
export function listEpisodeWatches(mediaId: number, seasonNumber: number, signal?: AbortSignal): Promise<EpisodeWatch[]> { return apiFetch(`/api/media/items/${mediaId}/seasons/${seasonNumber}/episode-watches`, { signal }); }
// A watch belongs to a series record's playthrough; its requests answer like other record changes.
export function createEpisodeWatch(entryId: number, seasonNumber: number, episodeNumber: number, providerEpisodeId: string, watchedAt: string): Promise<EpisodeWatchChange> {
  return apiFetch(`/api/media/trackings/${entryId}/seasons/${seasonNumber}/episode-watches`, {
    method: "POST", body: JSON.stringify({ episode_number: episodeNumber, provider_episode_id: providerEpisodeId, watched_at: watchedAt })
  });
}
export function deleteEpisodeWatch(watchId: number): Promise<EpisodeWatchChange> { return apiFetch(`/api/media/episode-watches/${watchId}`, { method: "DELETE" }); }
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
  const { source, media_type, title, release_year, images } = result;
  return { source, media_type, title, release_year, images: { poster: images.poster } };
}
