import { findCatalogEntry, sortRecords } from "../../lib/librarySelectors";
import { emptyCatalog, getPublicationTotal } from "../../lib/mediaDefinitions";
import { getCatalogDetailRows, type DetailRowsSource } from "./detailMetadata";
import type { Catalog, CatalogDetail, SearchResult } from "../../types/media";
import type { LibraryRecord, MediaItem, MediaStructure, TrackingEvent, TrackingRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { seasonOverview } from "./seasonOverview";

export function createLibraryDetailModel({
  baseStructureLoading,
  effectiveGroup,
  events,
  initialSeason,
  item,
  records,
  structure
}: {
  baseStructureLoading: boolean;
  effectiveGroup: string;
  events: TrackingEvent[];
  initialSeason?: string;
  item: MediaItem;
  records: TrackingRecord[];
  structure?: MediaStructure;
}) {
  const requestedSeasonNumber = initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item.media_type === "tv" && requestedSeasonNumber !== null;
  const sortedRelated = sortRecords(records.filter((record) =>
    record.scope.season_number === (isSeasonDetail ? requestedSeasonNumber : null)
  ));
  const latest = sortedRelated[0] ?? null;
  // TV seasons are recorded under the latest series playthrough.
  const seriesRecord = sortRecords(records.filter((record) => record.scope.season_number === null))[0] ?? null;
  const seasonOptions = item.media_type !== "tv" || isSeasonDetail || !structure ? [] : structure.groups
    .filter((group): group is typeof group & { number: number } => (group.number ?? 0) > 0)
    .sort((left, right) => left.number - right.number)
    .map((group) => ({
      number: group.number,
      title: group.title || `시즌 ${group.number}`,
      total: group.item_count,
      nextPlaythrough: Math.max(0, ...records.filter((record) => record.scope.season_number === group.number).map((record) => record.scope.playthrough)) + 1
    }));
  const selectedSeason = isSeasonDetail ? structure?.groups.find((group) => group.id === effectiveGroup) : undefined;
  const selectedOverview = isSeasonDetail
    ? seasonOverview(item.title, item.images.poster.url, item.catalog, requestedSeasonNumber, selectedSeason)
    : undefined;
  const displayItem: MediaItem = selectedOverview ? {
    ...item,
    catalog: selectedOverview.catalog,
    title: selectedOverview.title,
    release_year: selectedOverview.year,
    images: { ...item.images, poster: { ...item.images.poster, url: selectedOverview.posterUrl } }
  } : item;
  const facts: DetailRowsSource = {
    catalog: displayItem.catalog,
    classification: item.classification,
    media_type: item.media_type,
    provider: item.source.provider,
    release_year: displayItem.release_year,
    season_title: selectedOverview ? selectedSeason?.title || `시즌 ${requestedSeasonNumber}` : undefined,
    title: displayItem.title,
    total: selectedOverview ? selectedOverview.total : latest?.progress.total ?? null
  };
  const isGame = item.media_type === "game";
  return {
    credits: item.catalog.credits,
    displayItem,
    facts,
    isGame,
    isSeasonDetail,
    latest,
    requestedSeasonNumber,
    seasonMetadataLoading: isSeasonDetail && baseStructureLoading && !selectedSeason,
    seasonOptions,
    seriesRecord,
    visibleEvents: events.filter((event) => sortedRelated.some((record) => record.id === event.record.id)),
    visibleRecords: isGame ? (latest ? [latest] : []) : sortedRelated
  };
}

export function createCatalogDetailModel({ detail, initialSeason, library, preferences, result, structure }: {
  detail?: CatalogDetail;
  initialSeason?: string;
  library: LibraryRecord[];
  preferences: UserPreferences;
  result: SearchResult;
  structure?: MediaStructure;
}) {
  const season = result.media_type === "tv" ? initialSeason : undefined;
  const isSeasonDetail = season !== undefined;
  const existing = findCatalogEntry(result, library);
  // The result only previews its card, so the screen shows the work's details once they arrive.
  const catalog = detail?.catalog ?? emptyCatalog;
  const enrichedResult: SearchResult & { catalog: Catalog; source: CatalogDetail["source"] } = {
    ...result,
    // Without details the screen cannot tell whether the provider scores the work in detail.
    source: { ...result.source, supports_rating: detail?.source.supports_rating ?? false },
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
  const selectedSeason = structure?.groups.find((group) => group.id === season);
  const selectedOverview = isSeasonDetail ? seasonOverview(result.title, result.images.poster.url, catalog, season, selectedSeason) : undefined;
  const displayCatalog = selectedOverview?.catalog ?? catalog;
  const displayTitle = selectedOverview?.title ?? result.title;
  const rows = getCatalogDetailRows(selectedOverview ? { ...enrichedResult, catalog: displayCatalog, release_year: selectedOverview.year, total: selectedOverview.total } : enrichedResult, preferences);
  return { displayCatalog, displayTitle, enrichedResult, existing, isSeasonDetail, rows, season, selectedSeason };
}
