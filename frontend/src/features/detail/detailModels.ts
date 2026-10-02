import { sortTrackingEntries } from "../../lib/librarySelectors";
import { getPublicationTotal } from "../../lib/mediaDefinitions";
import { getCatalogDetailRows, mergeMediaMetadata, mergeProviderRaw } from "./detailMetadata";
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
  const seasonTrackingByParent = new Map<number, LibraryItem>();
  if (!isSeasonDetail) {
    for (const entry of trackings) {
      if (entry.season_number !== null && entry.parent_entry_id !== null) seasonTrackingByParent.set(entry.parent_entry_id, entry);
    }
  }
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
  const selectedOverview = isSeasonDetail ? seasonOverview(item.title, item.poster_url, item, requestedSeasonNumber, selectedSeason) : undefined;
  const displayItem: LibraryItem = selectedOverview ? {
    ...item,
    ...selectedOverview.metadata,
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
    seasonTrackingByParent,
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
  const metadata = mergeMediaMetadata(result.metadata, detail?.metadata, result.provider_key);
  const enrichedResult: SearchResult = {
    ...result,
    year: detail?.year !== undefined ? detail.year : result.year,
    original_title: detail?.original_title ?? result.original_title,
    library_category: result.library_category || metadata.library_category,
    total: ["book", "manga", "comic"].includes(result.media_type) ? getPublicationTotal(result.media_type, metadata) : result.total,
    raw: mergeProviderRaw(result.raw, detail?.raw),
    metadata
  };
  const selectedSeason = structure?.groups.find((group) => group.id === season);
  const selectedOverview = isSeasonDetail ? seasonOverview(result.title, result.poster_url, metadata, season, selectedSeason) : undefined;
  const displayMetadata = selectedOverview?.metadata ?? metadata;
  const displayTitle = selectedOverview?.title ?? result.title;
  const rows = getCatalogDetailRows(selectedOverview ? { ...enrichedResult, year: selectedOverview.year, total: selectedOverview.total } : enrichedResult, displayMetadata);
  return { displayMetadata, displayTitle, enrichedResult, existing, isSeasonDetail, metadata, rows, season, selectedSeason };
}
