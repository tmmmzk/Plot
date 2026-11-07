import { t } from "../i18n";
import type { MediaStructure } from "../types/library";
import type { CatalogCredits, CatalogDetail, CreditCollection, CreditDetail, CreditEntity, CreditPage, DiscoverResponse, MediaCategory, Rating, SearchResponse, SearchResult, StoredMediaType } from "../types/media";
import { apiFetch } from "./client";

export function searchMedia(query: string, category: MediaCategory | "", signal?: AbortSignal, page = 1): Promise<SearchResponse> {
  const params = new URLSearchParams({ query }); if (page > 1) params.set("page", String(page)); if (category) params.set("media_type", category);
  return apiFetch(`/api/media/search?${params.toString()}`, { signal });
}
export function getDiscover(category: MediaCategory, signal?: AbortSignal): Promise<DiscoverResponse> {
  return apiFetch(`/api/media/discover?${new URLSearchParams({ media_type: category }).toString()}`, { signal });
}
export function clearSearchCache(): Promise<{ ok: boolean }> { return apiFetch("/api/media/search/cache", { method: "DELETE" }); }
export function getCatalogDetail(result: Pick<SearchResult, "source" | "media_type" | "images">, signal?: AbortSignal): Promise<CatalogDetail> {
  const params = new URLSearchParams({ provider_key: result.source.provider, provider_id: result.source.id, media_type: result.media_type });
  if (result.images.poster.url) params.set("poster_url", result.images.poster.url);
  return apiFetch(`/api/media/catalog/detail?${params.toString()}`, { signal });
}
export function supportsCreditDetail(entity: CreditEntity) {
  return entity.ref?.provider === "anilist" && entity.ref.entity_type === "character"
    || entity.ref?.provider === "tmdb" && entity.ref.entity_type === "person";
}
export function getCharacterDetail(entity: CreditEntity, signal?: AbortSignal): Promise<CreditDetail> {
  if (!entity.ref || !supportsCreditDetail(entity)) return Promise.reject(new Error(t("common.catalog.unsupportedDetail")));
  const params = new URLSearchParams({ provider_key: entity.ref.provider, entity_type: entity.ref.entity_type, entity_id: entity.ref.provider_id });
  return apiFetch(`/api/media/characters/detail?${params.toString()}`, { signal });
}
export function getCatalogStructure(result: Pick<SearchResult, "source" | "media_type">, signal?: AbortSignal, group = ""): Promise<MediaStructure> {
  const params = new URLSearchParams({ provider_key: result.source.provider, provider_id: result.source.id, media_type: result.media_type });
  if (group) params.set("group", group);
  return apiFetch(`/api/media/catalog/structure?${params.toString()}`, { signal });
}
// With a group (a TV season), that season's own cast.
export function getCatalogCredits(result: Pick<SearchResult, "source" | "media_type">, collection: CreditCollection, cursor: string, query: string, signal?: AbortSignal, group = ""): Promise<CreditPage> {
  const params = new URLSearchParams({ provider_key: result.source.provider, provider_id: result.source.id, media_type: result.media_type });
  if (cursor) params.set("cursor", cursor); if (query) params.set("query", query); if (group) params.set("group", group);
  return apiFetch(`/api/media/catalog/credits/${collection}?${params.toString()}`, { signal });
}
// A group's own cast preview: a TV season's.
export function getCatalogGroupCredits(result: Pick<SearchResult, "source" | "media_type">, group: string, signal?: AbortSignal): Promise<CatalogCredits> {
  const params = new URLSearchParams({ provider_key: result.source.provider, provider_id: result.source.id, media_type: result.media_type, group });
  return apiFetch(`/api/media/catalog/credits/group?${params.toString()}`, { signal });
}
export function getRating(source: Rating["source"], work: { source: { provider: string; id: string }; media_type: StoredMediaType }, signal?: AbortSignal): Promise<Rating> {
  const params = new URLSearchParams({ source, provider_key: work.source.provider, provider_id: work.source.id, media_type: work.media_type });
  return apiFetch(`/api/media/catalog/rating?${params.toString()}`, { signal });
}
