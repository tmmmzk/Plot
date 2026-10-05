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
export type ScreenDetails = components["schemas"]["ScreenFacts"];
export type GameDetails = components["schemas"]["GameFacts"];
export type Catalog = components["schemas"]["CatalogOut"];
export type Publication = components["schemas"]["Publication"];
export type PublicationDate = components["schemas"]["PublicationDate"];
export type PublicationQuantity = components["schemas"]["PublicationQuantity"];
export type CharacterAppearance = components["schemas"]["CharacterAppearanceOut"];
export type CharacterAlternativeName = components["schemas"]["CharacterAlternativeNameOut"];
export type CharacterDetail = components["schemas"]["CharacterDetailOut"];
export type PersonDetail = components["schemas"]["PersonDetailOut"];
export type CreditDetail = CharacterDetail | PersonDetail;

export type Overview = components["schemas"]["OverviewFacts"];
export type ReleaseStatus = components["schemas"]["ReleaseStatus"];
export type ReleaseCode = NonNullable<ReleaseStatus["code"]>;
export type ProgressUnit = "item" | "episode" | "chapter" | "issue" | "hour" | "page" | "play";

// Every response about a work carries its facts and display images in the same place.
export type CatalogFacts = { catalog: Catalog; backdrop_url: string; progress_unit: ProgressUnit };
export type CatalogClassification = components["schemas"]["CatalogClassificationOut"];
export type SearchResult = {
  // A work opened from a list is already filed, so it has no basis.
  classification?: Pick<CatalogClassification, "automatic"> & Partial<Pick<CatalogClassification, "basis">>; provider_key: string; provider_name: string;
  provider_id: string; media_type: MediaType; title: string; subtitle: string; year: number | null;
  poster_url: string; external_url: string; total: number | null;
  // The category the screen it was opened from shows; the server's own is classification.automatic.
  context_category?: MediaType;
} & CatalogFacts & TitleFields;
export type CatalogDetail = { year?: number | null; classification: CatalogClassification; artwork_point_color: string } & CatalogFacts & TitleFields;
export type SearchProblem = { provider_key: string; provider_name: string; message: string };
export type SearchResponse = { pagination: { page: number; total_pages: number | null; has_next: boolean }; results: SearchResult[]; problems: SearchProblem[] };
export type DiscoverSection = { key: string; title: string; items: SearchResult[] };
export type DiscoverResponse = { media_type: DiscoverMediaType; sections: DiscoverSection[]; problems: SearchProblem[] };
export type RelationCode = components["schemas"]["RelatedMediaOut"]["relation"];
export type RelatedMedia = components["schemas"]["RelatedMediaOut"];
// A work another screen can open; only the related works list says how it relates.
export type LinkedMedia = Omit<RelatedMedia, "relation">;
