import type { MediaStructure } from "../types/library";
import type { CatalogDetail, CreditEntity, CharacterDetail, DiscoverMediaType, DiscoverResponse, MediaType, SearchResponse, SearchResult } from "../types/media";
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
export function supportsCreditDetail(entity: CreditEntity) {
  return entity.ref?.provider === "anilist" && entity.ref.entity_type === "character"
    || entity.ref?.provider === "tmdb" && entity.ref.entity_type === "person";
}
export function getCharacterDetail(mediaId: string, mediaType: string, entity: CreditEntity, signal?: AbortSignal): Promise<CharacterDetail> {
  if (!entity.ref || !supportsCreditDetail(entity)) return Promise.reject(new Error("상세 조회를 지원하지 않는 인물 또는 캐릭터입니다"));
  const params = new URLSearchParams({ provider_key: entity.ref.provider, media_id: mediaId, media_type: mediaType, character_name: entity.name, entity_id: entity.ref.provider_id, entity_type: entity.ref.entity_type });
  return apiFetch(`/api/media/characters/detail?${params.toString()}`, { signal });
}
export function getCatalogStructure(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type">, signal?: AbortSignal, group = ""): Promise<MediaStructure> {
  const params = new URLSearchParams({ provider_key: result.provider_key, provider_id: result.provider_id, media_type: result.media_type });
  if (group) params.set("group", group);
  return apiFetch(`/api/media/catalog/structure?${params.toString()}`, { signal });
}
