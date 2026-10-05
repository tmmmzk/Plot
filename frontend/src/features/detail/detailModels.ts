import { sortTrackingEntries } from "../../lib/librarySelectors";
import { getPublicationTotal } from "../../lib/mediaDefinitions";
import { getCatalogDetailRows, mergeCatalog } from "./detailMetadata";
import type { CatalogDetail, SearchResult } from "../../types/media";
import type { LibraryItem, LibrarySummary, MediaStructure, TrackingEvent } from "../../types/library";
import { seasonOverview } from "./seasonOverview";

export function createLibraryDetailModel({
  baseStructureLoading,
  effectiveGroup,
  events,
  initialSeason,
  item,
  structure,
  trackings
}: {
  baseStructureLoading: boolean;
  effectiveGroup: string;
  events: TrackingEvent[];
  initialSeason?: string;
  item: LibraryItem;
  structure?: MediaStructure;
  trackings: LibraryItem[];
}) {
  const requestedSeasonNumber = initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item.media_type === "tv" && requestedSeasonNumber !== null;
  const related = trackings.filter((entry) =>
    entry.media_id === item.media_id && entry.season_number === (isSeasonDetail ? requestedSeasonNumber : null)
  );
  if (!isSeasonDetail && !related.some((entry) => entry.id === item.id)) related.push(item);
  const sortedRelated = sortTrackingEntries(related);
  const latest = sortedRelated[0] ?? null;
  const seasonOptions = item.media_type !== "tv" || isSeasonDetail || !structure ? [] : structure.groups
    .filter((group): group is typeof group & { number: number } => (group.number ?? 0) > 0)
    .sort((left, right) => left.number - right.number)
    .map((group) => ({
      number: group.number,
      title: group.title || `시즌 ${group.number}`,
      total: group.item_count,
      nextPlaythrough: Math.max(0, ...trackings.filter((entry) => entry.season_number === group.number).map((entry) => entry.playthrough)) + 1
    }));
  const selectedSeason = isSeasonDetail ? structure?.groups.find((group) => group.id === effectiveGroup) : undefined;
  const selectedOverview = isSeasonDetail ? seasonOverview(item.title, item.poster_url, item.catalog, requestedSeasonNumber, selectedSeason) : undefined;
  const displayItem: LibraryItem = selectedOverview ? {
    ...item,
    catalog: selectedOverview.catalog,
    title: selectedOverview.title,
    poster_url: selectedOverview.posterUrl,
    release_year: selectedOverview.year,
    total: selectedOverview.total,
    season_number: requestedSeasonNumber,
    season_title: selectedSeason?.title || `시즌 ${requestedSeasonNumber}`,
    season_poster_url: selectedSeason?.poster_url || ""
  } : item;
  const isGame = item.media_type === "game" || item.media_type === "boardgame";
  return {
    credits: item.catalog.credits,
    displayItem,
    isGame,
    isSeasonDetail,
    latest,
    requestedSeasonNumber,
    seasonMetadataLoading: isSeasonDetail && baseStructureLoading && !selectedSeason,
    seasonOptions,
    visibleEvents: events.filter((event) => sortedRelated.some((entry) => entry.id === event.entry_id)),
    visibleRecords: isGame ? (latest ? [latest] : []) : sortedRelated
  };
}

export function createCatalogDetailModel({ detail, initialSeason, library, result, structure }: {
  detail?: CatalogDetail;
  initialSeason?: string;
  library: LibrarySummary[];
  result: SearchResult;
  structure?: MediaStructure;
}) {
  const season = result.media_type === "tv" ? initialSeason : undefined;
  const isSeasonDetail = season !== undefined;
  const existing = library.find((item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type);
  const catalog = mergeCatalog(result.catalog, detail?.catalog, result.provider_key);
  const enrichedResult: SearchResult = {
    ...result,
    year: detail?.year !== undefined ? detail.year : result.year,
    original_title: detail?.original_title ?? result.original_title,
    // The details see more of the work than a search result, so their category is the one adding gets.
    library_category: detail?.library_category || result.library_category,
    classification_basis: detail?.classification_basis || result.classification_basis,
    total: ["book", "manga", "comic"].includes(result.media_type) ? getPublicationTotal(result.media_type, catalog) : result.total,
    catalog,
    backdrop_url: detail?.backdrop_url || result.backdrop_url,
    progress_unit: detail?.progress_unit ?? result.progress_unit
  };
  const selectedSeason = structure?.groups.find((group) => group.id === season);
  const selectedOverview = isSeasonDetail ? seasonOverview(result.title, result.poster_url, catalog, season, selectedSeason) : undefined;
  const displayCatalog = selectedOverview?.catalog ?? catalog;
  const displayTitle = selectedOverview?.title ?? result.title;
  const rows = getCatalogDetailRows(selectedOverview ? { ...enrichedResult, catalog: displayCatalog, year: selectedOverview.year, total: selectedOverview.total } : enrichedResult);
  return { displayCatalog, displayTitle, enrichedResult, existing, isSeasonDetail, rows, season, selectedSeason };
}
