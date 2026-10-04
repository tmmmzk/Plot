export type MediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book" | "comic" | "boardgame";
export type DiscoverMediaType = Exclude<MediaType, "comic" | "boardgame">;

import type { components } from "./catalog.generated";

export type TitleFields = Pick<components["schemas"]["SearchResultOut"], "original_title">;
export type EntityRef = components["schemas"]["EntityRef"];
export type CreditEntity = components["schemas"]["CreditEntity"];
export type CharacterParticipation = components["schemas"]["CharacterParticipation"];
export type PerformanceCredit = components["schemas"]["PerformanceCredit"];
export type CatalogCredits = components["schemas"]["CatalogCreditsOut"];
export type CatalogContributors = components["schemas"]["CatalogContributorsOut"];
export type PersonContribution = components["schemas"]["PersonContribution"];
export type CompanyContribution = components["schemas"]["CompanyContribution"];
export type Runtime = components["schemas"]["Runtime"];
export type ScreenDetails = components["schemas"]["ScreenDetails"];
export type GameDetails = components["schemas"]["GameDetails"];
export type Catalog = components["schemas"]["CatalogOut"];
export type Publication = components["schemas"]["Publication"];
export type PublicationDate = components["schemas"]["PublicationDate"];
export type PublicationQuantity = components["schemas"]["PublicationQuantity"];
export type CharacterAppearance = components["schemas"]["CharacterAppearanceOut"];
export type CharacterAlternativeName = components["schemas"]["CharacterAlternativeNameOut"];
export type CharacterDetail = components["schemas"]["CharacterDetailOut"];
export type PersonDetail = components["schemas"]["PersonDetailOut"];
export type CreditDetail = CharacterDetail | PersonDetail;

export type MediaMetadata = {
  library_category?: string; classification_basis?: string;
  score_scale?: number; description: string; backdrop_url: string; backdrop_focus_x?: number; backdrop_focus_y?: number;
  genres: string[]; media_format: string; media_status: string; source: string;
  average_score: number | null; season: string; season_year: number | null;
  catalog: Catalog; release_date: string; end_date: string;
  episode_count: number | null; progress_unit: "item" | "episode" | "chapter" | "issue" | "hour" | "page" | "play";
};
export type SearchResult = {
  library_category?: string; classification_basis?: string; provider_key: string; provider_name: string;
  provider_id: string; media_type: MediaType; title: string; subtitle: string; year: number | null;
  poster_url: string; external_url: string; total: number | null; raw: Record<string, unknown>; metadata: MediaMetadata;
} & TitleFields;
export type CatalogDetail = { year?: number | null; raw: Record<string, unknown>; metadata: MediaMetadata; artwork_point_color: string } & TitleFields;
export type SearchProblem = { provider_key: string; provider_name: string; message: string };
export type SearchResponse = { pagination: { page: number; total_pages: number | null; has_next: boolean }; results: SearchResult[]; problems: SearchProblem[] };
export type DiscoverSection = { key: string; title: string; items: SearchResult[] };
export type DiscoverResponse = { media_type: DiscoverMediaType; sections: DiscoverSection[]; problems: SearchProblem[] };
export type RelationCode = components["schemas"]["RelatedMediaOut"]["relation"];
export type RelatedMedia = { id: string; title: string; subtitle: string; relation: RelationCode; media_type: string; poster_url: string; external_url: string; release_year: number | null } & TitleFields;
// A work another screen can open; only the related works list says how it relates.
export type LinkedMedia = Omit<RelatedMedia, "relation">;
