import type { Provider, ProviderPatch, SearchCategorySources } from "../types/providers";
import { apiFetch } from "./client";

export function listProviders(): Promise<Provider[]> { return apiFetch("/api/providers"); }
export function getSearchSourceOptions(signal?: AbortSignal): Promise<SearchCategorySources[]> {
  return apiFetch("/api/providers/search-sources", { signal });
}
export function updateProvider(providerKey: string, patch: ProviderPatch): Promise<Provider> {
  return apiFetch(`/api/providers/${providerKey}`, { method: "PATCH", body: JSON.stringify(patch) });
}
