import type { components } from "./catalog.generated";
import type { MediaCategory } from "./workKinds";

export type { MediaCategory, StoredMediaType } from "./workKinds";

export type EntityRef = components["schemas"]["EntityRef"];
export type CreditEntity = components["schemas"]["CreditEntity"];
// A character with the performances that play it, and a performer whose performances tie to no listed character.
export type CharacterCredit = components["schemas"]["CharacterCredit"];
export type PerformerCredit = components["schemas"]["PerformerCredit"];
export type PerformanceCredit = components["schemas"]["PerformanceCredit"];
export type CatalogCredits = components["schemas"]["CatalogCreditsOut"];
// One page of a work's whole character or performer list; `next` goes back unchanged as the cursor.
type CharacterCreditPage = components["schemas"]["CharacterCreditPageOut"];
type PerformerCreditPage = components["schemas"]["PerformerCreditPageOut"];
export type CreditPage = CharacterCreditPage | PerformerCreditPage;
export type CreditCollection = "characters" | "performers";
export type CatalogContributors = components["schemas"]["CatalogContributorsOut"];
export type PersonContribution = components["schemas"]["PersonContribution"];
export type CompanyContribution = components["schemas"]["CompanyContribution"];
export type Runtime = components["schemas"]["Runtime"];
export type ScreenDetails = components["schemas"]["ScreenFacts"];
export type GameDetails = components["schemas"]["GameFacts"];
export type Catalog = components["schemas"]["CatalogOut"];
export type CatalogPreview = components["schemas"]["CatalogPreviewOut"];
export type Publication = components["schemas"]["Publication"];
export type PartialDate = components["schemas"]["PartialDate"];
export type PublicationQuantity = components["schemas"]["PublicationQuantity"];
export type CharacterAppearance = components["schemas"]["CharacterAppearanceOut"];
export type CharacterDetail = components["schemas"]["CharacterDetailOut"];
export type PersonDetail = components["schemas"]["PersonDetailOut"];
export type CreditDetail = CharacterDetail | PersonDetail;

export type Overview = components["schemas"]["OverviewFacts"];
/** What one rating site tells of a work (`GET /catalog/rating`), read when the screen opens it. */
export type Rating = components["schemas"]["RatingOut"];
export type ReleaseStatus = components["schemas"]["ReleaseStatus"];
export type ReleaseCode = NonNullable<ReleaseStatus["code"]>;
export type ProgressUnit = components["schemas"]["MediaItemOut"]["progress_unit"];

// Every response that points at a work names it this way; the work response holds the same fields.
export type ItemSummary = Pick<components["schemas"]["RelatedMediaOut"], "title" | "original_title" | "media_type" | "release_year" | "source" | "images"> & { classification?: Pick<components["schemas"]["CatalogClassificationOut"], "automatic"> };
type CatalogFacts = { catalog: Catalog; progress_unit: ProgressUnit };
type CatalogClassification = components["schemas"]["CatalogClassificationOut"];
export type SearchResult = Omit<ItemSummary, "images"> & {
  // A work opened from a list is already filed, so it has no basis.
  classification?: Pick<CatalogClassification, "automatic"> & Partial<Pick<CatalogClassification, "basis">>;
  // The provider backdrop through the image proxy; "" for none.
  images: { poster: { url: string }; backdrop: { url: string } };
  total: number | null;
  // The category the screen it was opened from shows; the server's own is classification.automatic.
  context_category?: MediaCategory;
  // What its card shows; the catalog screen fetches the work's details.
  preview: CatalogPreview;
  progress_unit: ProgressUnit;
};
export type CatalogDetail = Omit<components["schemas"]["CatalogDetailOut"], "catalog"> & CatalogFacts;
/** The problems Plot itself names in search and Discover results; the screen words these instead of the message. */
export type SearchProblemCode = "late" | "search_unreadable" | "response_unreadable" | "disabled";
export type SearchProblem = { provider_key: string; provider_name: string; message: string; code: SearchProblemCode | "" };
/** The user's record of a work, as a link to it needs it: the record and the work's address. */
export type LibraryEntryRef = components["schemas"]["LibraryEntryRefOut"];
/** A search result, with the user's record of the work when it is in the library. */
export type SearchHit = SearchResult & { library_entry?: LibraryEntryRef | null };
export type SearchResponse = { pagination: { page: number; total_pages: number | null; has_next: boolean }; results: SearchHit[]; problems: SearchProblem[] };
export type DiscoverSection = { key: string; items: SearchResult[] };
export type DiscoverResponse = { media_type: MediaCategory; sections: DiscoverSection[]; problems: SearchProblem[] };
export type RelationCode = components["schemas"]["RelatedMediaOut"]["relation"];
export type RelatedMedia = components["schemas"]["RelatedMediaOut"];
