import type { CatalogSettings, Provider, ProviderPatch, SearchCategorySources } from "../types/providers";
import { apiFetch } from "./client";

export function listProviders(): Promise<Provider[]> { return apiFetch("/api/providers"); }
export function getSearchSourceOptions(signal?: AbortSignal): Promise<SearchCategorySources[]> {
  return apiFetch("/api/providers/search-sources", { signal });
}
export function updateProvider(providerKey: string, patch: ProviderPatch): Promise<Provider> {
  return apiFetch(`/api/providers/${providerKey}`, { method: "PATCH", body: JSON.stringify(patch) });
}
export function getCatalogSettings(): Promise<CatalogSettings> { return apiFetch("/api/providers/catalog-settings"); }
export function updateCatalogSettings(settings: CatalogSettings): Promise<CatalogSettings> {
  return apiFetch("/api/providers/catalog-settings", { method: "PUT", body: JSON.stringify(settings) });
}
