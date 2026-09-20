import type { MediaStructure } from "../types/library";
import type { CatalogDetail, CharacterCredit, CharacterDetail, DiscoverMediaType, DiscoverResponse, MediaType, SearchResponse, SearchResult } from "../types/media";
import { apiFetch } from "./client";

export function searchMedia(query: string, mediaType: MediaType | "", signal?: AbortSignal, page = 1): Promise<SearchResponse> {
  const params = new URLSearchParams({ query }); if (page > 1) params.set("page", String(page)); if (mediaType) params.set("media_type", mediaType);
  return apiFetch(`/api/media/search?${params.toString()}`, { signal });
}
export function getDiscover(mediaType: DiscoverMediaType, signal?: AbortSignal): Promise<DiscoverResponse> {
  return apiFetch(`/api/media/discover?${new URLSearchParams({ media_type: mediaType }).toString()}`, { signal });
}
export function clearSearchCache(): Promise<{ ok: boolean }> { return apiFetch("/api/media/search/cache", { method: "DELETE" }); }
export function getCatalogDetail(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type" | "poster_url">, signal?: AbortSignal): Promise<CatalogDetail> {
  const params = new URLSearchParams({ provider_key: result.provider_key, provider_id: result.provider_id, media_type: result.media_type });
  if (result.poster_url) params.set("poster_url", result.poster_url);
  return apiFetch(`/api/media/catalog/detail?${params.toString()}`, { signal });
}
export function getCharacterDetail(providerKey: string, mediaId: string, mediaType: string, character: CharacterCredit, signal?: AbortSignal): Promise<CharacterDetail> {
  const params = new URLSearchParams({ provider_key: providerKey, media_id: mediaId, media_type: mediaType, character_name: character.name });
  if (character.provider_id) params.set("entity_id", character.provider_id);
  if (character.role) params.set("role", character.role);
  if (character.credit_id) params.set("credit_id", character.credit_id);
  if (character.episode_count !== null) params.set("episode_count", String(character.episode_count));
  return apiFetch(`/api/media/characters/detail?${params.toString()}`, { signal });
}
export function getCatalogStructure(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type">, signal?: AbortSignal, group = ""): Promise<MediaStructure> {
  const params = new URLSearchParams({ provider_key: result.provider_key, provider_id: result.provider_id, media_type: result.media_type });
  if (group) params.set("group", group);
  return apiFetch(`/api/media/catalog/structure?${params.toString()}`, { signal });
}
