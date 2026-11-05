import { type Translate } from "../../i18n";
import { findCatalogEntry, sortRecords } from "../../lib/librarySelectors";
import { emptyCatalog, getPublicationTotal, seasonNumberLabel, unloadedCatalogFacts } from "../../lib/mediaDefinitions";
import { getCatalogDetailRows, type DetailRowsSource } from "./detailMetadata";
import type { Catalog, CatalogDetail, SearchResult } from "../../types/media";
import type { LibraryItem, LibraryRecord, MediaItem, MediaStructure, TrackingEvent, TrackingRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { expectedCreditKind } from "./characterPresentation";
import type { SeasonLoading } from "./seasonOverview";

// The parts of a work's page that stand in place while they are on their way.
export type DetailLoading = Partial<SeasonLoading> & {
  actions?: boolean;
  backdrop?: boolean;
  genres?: boolean;
  originalTitle?: boolean;
  records?: boolean;
};

export function isDetailLoading(loading: DetailLoading | undefined) {
  return Object.values(loading ?? {}).some(Boolean);
}

// What a work's page waits for from its details: where it opened from already gives the title and poster.
export function workDetailLoading(work: Parameters<typeof expectedCreditKind>[0]): DetailLoading {
  // Book providers give no backdrop, genres or original title, and game ones no original title, so holding
  // their places would only move the page when the details arrive.
  const book = work.media_type === "book";
  return {
    actions: true,
    backdrop: !book,
    cast: expectedCreditKind(work) !== null,
    facts: true,
    genres: !book,
    originalTitle: !book && work.media_type !== "game",
    score: true,
    synopsis: true
  };
}

// What a season page waits for from the work's details, besides what its season waits for.
export function seasonDetailLoading(season: SeasonLoading): DetailLoading {
  return { ...season, actions: true, backdrop: true, facts: true, genres: true, originalTitle: true };
}

// A library page also waits for its records; a library row already gives the original title.
export function libraryDetailLoading(item: MediaItem, { details, records, season }: { details: boolean; records: boolean; season?: SeasonLoading }): DetailLoading | undefined {
  const waiting = details ? { ...(season ? seasonDetailLoading(season) : workDetailLoading(item)), originalTitle: false } : season;
  return records ? { ...waiting, actions: true, records: true, score: true } : waiting;
}

// The work as its library row gives it, to draw its page at once while the rest is on its way.
export function libraryItemPreview(work: LibraryItem): MediaItem {
  const poster = work.images.poster.url;
  return {
    catalog: emptyCatalog,
    classification: work.classification,
    id: work.id,
    images: {
      backdrop: { custom: false, default_url: "", focus: { x: 0.5, y: 0.5 }, url: "" },
      point_color: "",
      poster: { custom: false, default_url: poster, url: poster }
    },
    media_type: work.media_type,
    next_release: work.next_release,
    original_title: work.original_title,
    progress_unit: unloadedCatalogFacts(work.media_type).progress_unit,
    refreshed: false,
    release_year: work.release_year,
    slug: work.slug,
    source: { ...work.source, rating_sources: [], supports_refresh: false },
    title: work.title
  };
}

export function createLibraryDetailModel(t: Translate, {
  events,
  item,
  records,
  structure
}: {
  events: TrackingEvent[];
  item: MediaItem;
  records: TrackingRecord[];
  structure?: MediaStructure;
}) {
  const sortedRelated = sortRecords(records.filter((record) => record.scope.season_number === null));
  const latest = sortedRelated[0] ?? null;
  const seasonOptions = item.media_type !== "tv" || !structure ? [] : structure.groups
    .filter((group): group is typeof group & { number: number } => (group.number ?? 0) > 0)
    .sort((left, right) => left.number - right.number)
    .map((group) => ({
      number: group.number,
      title: group.title || seasonNumberLabel(t, group.number),
      total: group.item_count,
      nextPlaythrough: Math.max(0, ...records.filter((record) => record.scope.season_number === group.number).map((record) => record.scope.playthrough)) + 1
    }));
  const facts: DetailRowsSource = {
    catalog: item.catalog,
    classification: item.classification,
    media_type: item.media_type,
    provider: item.source.provider,
    release_year: item.release_year,
    title: item.title,
    total: latest?.progress.total ?? null
  };
  const isGame = item.media_type === "game";
  return {
    credits: item.catalog.credits,
    displayItem: item,
    facts,
    isGame,
    latest,
    // The colour of the poster shown; a season's is null while it is still on its way.
    pointColor: item.images.point_color as string | null,
    seasonOptions,
    seriesRecord: latest,
    visibleEvents: events.filter((event) => sortedRelated.some((record) => record.id === event.record.id)),
    visibleRecords: isGame ? (latest ? [latest] : []) : sortedRelated
  };
}

export function createCatalogDetailModel(t: Translate, { detail, library, preferences, result }: {
  detail?: CatalogDetail;
  library: LibraryRecord[];
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const existing = findCatalogEntry(result, library);
  // The result only previews its card, so the screen shows the work's details once they arrive.
  const catalog = detail?.catalog ?? emptyCatalog;
  const enrichedResult: SearchResult & { catalog: Catalog; source: CatalogDetail["source"] } = {
    ...result,
    // Without details the screen cannot tell which rating sources to ask about the work.
    source: { ...result.source, rating_sources: detail?.source.rating_sources ?? [] },
    release_year: detail?.release_year !== undefined ? detail.release_year : result.release_year,
    original_title: detail?.original_title ?? result.original_title,
    // The details see more of the work than a search result, so their category is the one adding gets.
    classification: detail?.classification ?? result.classification,
    total: detail && ["book", "manga"].includes(result.media_type) ? getPublicationTotal(result.media_type, catalog) : result.total,
    catalog,
    // A work opened from an address or another work has no preview until its details give one.
    preview: detail?.preview ?? result.preview,
    images: { ...result.images, backdrop: { url: detail?.images.backdrop.url || result.images.backdrop.url } },
    progress_unit: detail?.progress_unit ?? result.progress_unit
  };
  return {
    credits: catalog.credits,
    displayCatalog: catalog,
    displayTitle: result.title,
    posterUrl: result.images.poster.url,
    enrichedResult,
    existing,
    rows: getCatalogDetailRows(t, enrichedResult, preferences)
  };
}
