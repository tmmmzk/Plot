import type { MediaList, MediaListKind, MediaListSummary, MediaListWrite, SmartListOptions, SmartListPreview, SmartListRules, SmartListRulesPatch } from "../types/lists";
import type { SearchResult, StoredMediaType } from "../types/media";
import { additionSeed } from "./library";
import { apiFetch } from "./client";

export function setListSharing(id: number, enabled: boolean): Promise<MediaList> { return apiFetch(`/api/media/lists/${id}/share`, { method: enabled ? "POST" : "DELETE" }); }
export function listMediaLists(signal?: AbortSignal): Promise<MediaListSummary[]> { return apiFetch("/api/media/lists", { signal }); }
/** A work as the list endpoints name it: its library ID, or a search result's provider identity. */
export type ListWork = { mediaId?: number; mediaType?: StoredMediaType; source?: Pick<SearchResult["source"], "provider" | "id"> };

function listWorkParams({ mediaId, mediaType, source }: ListWork): string {
  const params = new URLSearchParams();
  if (mediaId !== undefined) params.set("media_id", String(mediaId));
  if (source) {
    params.set("provider_key", source.provider);
    params.set("provider_id", source.id);
  }
  if (mediaType) params.set("media_type", mediaType);
  return params.toString();
}

export function listMediaListMemberships(work: ListWork, signal?: AbortSignal): Promise<number[]> {
  return apiFetch(`/api/media/lists/memberships?${listWorkParams(work)}`, { signal });
}
export function previewSmartList(rules: SmartListRules, signal?: AbortSignal): Promise<SmartListPreview> { return apiFetch("/api/media/lists/preview", { method: "POST", body: JSON.stringify({ rules }), signal }); }
export function getSmartListOptions(signal?: AbortSignal): Promise<SmartListOptions> { return apiFetch("/api/media/lists/smart-options", { signal }); }
/** The server merges the parts sent into the saved rules, so a save never undoes parts it left out. */
export function updateSmartListRules(listId: number, rules: SmartListRulesPatch): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}/rules`, { method: "PATCH", body: JSON.stringify({ rules }) }); }
export function convertMediaList(listId: number, kind: MediaListKind): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}/kind`, { method: "POST", body: JSON.stringify({ kind }) }); }
export function getMediaList(listId: number, signal?: AbortSignal): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}`, { signal }); }
export function createMediaList(payload: MediaListWrite): Promise<MediaList> { return apiFetch("/api/media/lists", { method: "POST", body: JSON.stringify(payload) }); }
export function updateMediaList(listId: number, payload: MediaListWrite): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}`, { method: "PUT", body: JSON.stringify(payload) }); }
export function deleteMediaList(listId: number): Promise<{ ok: boolean }> { return apiFetch(`/api/media/lists/${listId}`, { method: "DELETE" }); }
export function addLibraryMediaToList(listId: number, mediaId: number): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}/items/${mediaId}`, { method: "POST" }); }
export function addCatalogMediaToList(listId: number, result: SearchResult): Promise<MediaList> {
  return apiFetch(`/api/media/lists/${listId}/items`, { method: "POST", body: JSON.stringify(additionSeed(result)) });
}
export function removeMediaFromList(listId: number, work: ListWork): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}/items?${listWorkParams(work)}`, { method: "DELETE" }); }
/** Saves a list's works in order; refused with `list_items_changed` if its works are no longer `baseMediaIds`. */
export function saveMediaListItems(listId: number, mediaIds: number[], baseMediaIds: number[]): Promise<MediaList> {
  return apiFetch(`/api/media/lists/${listId}/items`, { method: "PUT", body: JSON.stringify({ media_ids: mediaIds, base_media_ids: baseMediaIds }) });
}
export function uploadMediaListCover(listId: number, file: File, focus: { x: number; y: number }): Promise<MediaList> {
  const body = new FormData(); body.append("file", file); body.append("focus_x", String(focus.x)); body.append("focus_y", String(focus.y));
  return apiFetch(`/api/media/lists/${listId}/cover`, { method: "POST", body });
}
export function updateMediaListCoverFocus(listId: number, focus: { x: number; y: number }): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}/cover/focus`, { method: "PATCH", body: JSON.stringify(focus) }); }
export function deleteMediaListCover(listId: number): Promise<MediaList> { return apiFetch(`/api/media/lists/${listId}/cover`, { method: "DELETE" }); }
