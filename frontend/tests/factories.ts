// Defaults for API shapes, so a test writes only the values it is about.
import { emptyCatalog, storedMediaType, unloadedCatalogFacts } from "../src/lib/mediaDefinitions";
import type { LibraryItem, LibraryRecord, MediaItem, RecordScope, TrackingRecord } from "../src/types/library";
import type {
  CatalogContributors, CatalogCredits, CatalogDetail, CharacterCredit, CreditEntity, MediaCategory, PerformanceCredit, PerformerCredit, SearchResult
} from "../src/types/media";

// A test names a work's stored type by its word, as the server's JSON does.
type Overrides<T> = Partial<Omit<T, "media_type">> & { media_type?: string };

export function workScope(overrides: Partial<RecordScope> = {}): RecordScope {
  return { kind: "work", playthrough: 1, season_number: null, parent_id: null, season: null, counts_seasons: false, ...overrides };
}

export function trackingRecord(overrides: Partial<TrackingRecord> = {}): TrackingRecord {
  return {
    id: 1, status: "in_progress", score: null, last_score: overrides.score ?? null, notes: "", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    scope: workScope(), progress: { value: 0, total: null, unit: "item" }, dates: { started: null, finished: null },
    ...overrides
  };
}

export function libraryItem(overrides: Overrides<LibraryItem> = {}): LibraryItem {
  const kind = (overrides.media_type ?? "movie") as MediaCategory;
  return {
    id: 1, slug: "work", previous_slugs: [], title: "작품", original_title: null, release_year: null, release_status: null,
    duration_minutes: null, next_release: null, images: { poster: { url: "" } },
    source: { provider: "tmdb", id: "1", url: "" }, classification: { automatic: kind, effective: kind, override: null },
    ...overrides, media_type: storedMediaType(kind)
  };
}

export function libraryRecord({ item, ...overrides }: Partial<Omit<LibraryRecord, "item">> & { item?: Overrides<LibraryItem> } = {}): LibraryRecord {
  const { notes: _notes, ...record } = trackingRecord(overrides);
  return { ...record, item: libraryItem(item) };
}

// A search result as the catalog screen gets it, before its details load.
export function searchResult(overrides: Overrides<SearchResult> = {}): SearchResult {
  const mediaType = storedMediaType((overrides.media_type ?? "movie") as MediaCategory);
  return {
    title: "작품", original_title: null, release_year: null, total: null,
    source: { provider: "tmdb", id: "1", url: "" }, images: { poster: { url: "" }, backdrop: { url: "" } },
    ...unloadedCatalogFacts(mediaType), ...overrides, media_type: mediaType
  };
}

// A provider's details for a work.
export function catalogDetail(overrides: Partial<CatalogDetail> = {}): CatalogDetail {
  return {
    source: { rating_sources: [] }, catalog: emptyCatalog, classification: { automatic: "movie", basis: "provider" }, images: { backdrop: { url: "" }, point_color: "" },
    original_title: null, preview: unloadedCatalogFacts(storedMediaType("movie")).preview, progress_unit: "item", ...overrides
  };
}

// A work in the user's library, as its detail screen gets it.
export function mediaItem(overrides: Overrides<MediaItem> = {}): MediaItem {
  const kind = (overrides.media_type ?? "movie") as MediaCategory;
  return {
    id: 1, slug: "work", title: "작품", original_title: null, release_year: null, next_release: null, refreshed: true,
    progress_unit: unloadedCatalogFacts(storedMediaType(kind)).progress_unit, catalog: emptyCatalog,
    classification: { automatic: kind, effective: kind, override: null },
    source: { provider: "tmdb", id: "1", url: "", supports_refresh: true, rating_sources: [] },
    images: {
      poster: { url: "", default_url: "", custom: false },
      backdrop: { url: "", default_url: "", custom: false, focus: { x: 0.5, y: 0.5 } }, point_color: ""
    },
    ...overrides, media_type: storedMediaType(kind)
  };
}

type Person = CatalogContributors["people"]["items"][number];
type Company = CatalogContributors["companies"]["items"][number];

export function person(name: string, roles: Person["roles"], { source = "author", source_roles = [] }: Partial<Pick<Person, "source" | "source_roles">> = {}): Person {
  return { person: { ref: null, name, native_name: null, image_url: null, external_url: null }, roles, source_roles, source };
}

export function company(name: string, roles: Company["roles"], source: Company["source"] = "production_companies"): Company {
  return { name, roles, source };
}

export function contributors(people: Person[] = [], companies: Company[] = []): CatalogContributors {
  const collection = <T,>(items: T[]) => ({ items, sources: {}, availability: items.length ? "available" as const : "unavailable" as const });
  return { people: collection(people), companies: collection(companies) };
}

// A person or character at a provider; without an ID, `provider` is ignored.
export function entity(name: string, { id, provider = "tmdb", type = "person", native_name = null, external_url = null }: {
  id?: string; provider?: "tmdb" | "anilist"; type?: "person" | "character"; native_name?: string | null; external_url?: string | null;
} = {}): CreditEntity {
  return { name, native_name, image_url: null, external_url, ref: id ? { provider, entity_type: type, provider_id: id } : null };
}

export function performance(performer: CreditEntity, character_name: string, overrides: Partial<PerformanceCredit> = {}): PerformanceCredit {
  return { performer, character_name, character_ref: null, performance_type: "unknown", language: null, source_credit_id: null, episode_count: null, ...overrides };
}

// A performer as the server groups them: the person and every role they play in the work.
export function performer(person: CreditEntity, roles: string[], overrides: Partial<PerformanceCredit> = {}): PerformerCredit {
  return { performer: person, performances: roles.map((role) => performance(person, role, overrides)) };
}

export function character(person: CreditEntity, voices: PerformanceCredit[] = [], participation_role: CharacterCredit["participation_role"] = "MAIN"): CharacterCredit {
  return { character: person, participation_role, source_role: participation_role, performances: voices };
}

export function credits({ characters = [], performers = [], performerTotal, coverage = "complete" }: {
  characters?: CharacterCredit[]; performers?: PerformerCredit[]; performerTotal?: number; coverage?: "complete" | "partial" | "unknown";
} = {}): CatalogCredits {
  return {
    characters: { items: characters, total: characters.length, coverage, availability: characters.length ? "available" : "unavailable" },
    performers: { items: performers, total: performerTotal ?? performers.length, coverage, availability: performers.length ? "available" : "unavailable" }
  };
}
