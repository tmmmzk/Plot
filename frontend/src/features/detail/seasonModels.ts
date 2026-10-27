import { sortRecords } from "../../lib/librarySelectors";
import type { MediaItem, MediaStructure, TrackingEvent, TrackingRecord } from "../../types/library";
import { getCatalogDetailRows, type DetailRowsSource } from "./detailMetadata";
import { createCatalogDetailModel, type createLibraryDetailModel } from "./detailModels";
import { seasonOverview } from "./seasonOverview";

export function createLibrarySeasonModel({ item, records, events, structure, season }: {
  item: MediaItem;
  records: TrackingRecord[];
  events: TrackingEvent[];
  structure?: MediaStructure;
  season: string;
}): ReturnType<typeof createLibraryDetailModel> {
  const number = Number(season);
  const group = structure?.groups.find((group) => group.id === season);
  const overview = seasonOverview(item.title, item.images.poster.url, item.catalog, number, group);
  const displayItem: MediaItem = {
    ...item,
    catalog: overview.catalog,
    title: overview.title,
    release_year: overview.year,
    images: { ...item.images, poster: { ...item.images.poster, url: overview.posterUrl } }
  };
  const visibleRecords = sortRecords(records.filter((record) => record.scope.season_number === number));
  const facts: DetailRowsSource = {
    catalog: displayItem.catalog,
    classification: item.classification,
    media_type: item.media_type,
    provider: item.source.provider,
    release_year: displayItem.release_year,
    season_title: group?.title || `시즌 ${number}`,
    title: displayItem.title,
    total: overview.total
  };
  return {
    credits: item.catalog.credits,
    displayItem,
    facts,
    isGame: false,
    latest: visibleRecords[0] ?? null,
    seasonOptions: [],
    // Creating another season record starts from the latest series record.
    seriesRecord: sortRecords(records.filter((record) => record.scope.season_number === null))[0] ?? null,
    visibleRecords,
    visibleEvents: events.filter((event) => visibleRecords.some((record) => record.id === event.record.id))
  };
}

export function createCatalogSeasonModel({ season, structure, ...input }: Parameters<typeof createCatalogDetailModel>[0] & {
  season: string;
  structure?: MediaStructure;
}) {
  const base = createCatalogDetailModel(input);
  const group = structure?.groups.find((group) => group.id === season);
  const overview = seasonOverview(input.result.title, input.result.images.poster.url, base.enrichedResult.catalog, season, group);
  return {
    ...base,
    displayCatalog: overview.catalog,
    displayTitle: overview.title,
    posterUrl: overview.posterUrl,
    rows: getCatalogDetailRows({ ...base.enrichedResult, catalog: overview.catalog, release_year: overview.year, total: overview.total }, input.preferences)
  };
}
