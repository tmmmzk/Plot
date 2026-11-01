import type { MediaCategory } from "./media";

export type SearchCategorySources = { media_type: MediaCategory; default_sources: string[]; sources: Array<{ provider_key: string; display_name: string; available: boolean }> };
export type Provider = { provider_key: string; display_name: string; enabled: boolean; media_types: MediaCategory[]; settings: Record<string, unknown>; credentials_configured: boolean };
export type ProviderPatch = { enabled?: boolean; settings?: Record<string, unknown>; credentials?: Record<string, unknown>; clear_credentials?: boolean };
export type MetadataLanguage = "ko" | "en" | "ja";
export type MetadataCountry = "KR" | "US" | "JP";
export type CatalogSettings = { metadata_language: MetadataLanguage; metadata_country: MetadataCountry };
