import { sortRecords } from "../../lib/librarySelectors";
import type { MediaItem, TrackingEvent, TrackingRecord } from "../../types/library";
import { getCatalogDetailRows, type DetailRowsSource } from "./detailMetadata";
import { createCatalogDetailModel, type createLibraryDetailModel } from "./detailModels";
import { type SeasonData, type SeasonLoading, seasonOverview } from "./seasonOverview";

export function createLibrarySeasonModel({ item, records, events, seasonData, season }: {
  item: MediaItem;
  records: TrackingRecord[];
  events: TrackingEvent[];
  seasonData: SeasonData;
  season: string;
}): ReturnType<typeof createLibraryDetailModel> & { loading: SeasonLoading } {
  const number = Number(season);
  const group = seasonData.detail ?? seasonData.listed;
  const overview = seasonOverview(item.title, item.images.poster.url, item.catalog, seasonData);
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
    season_title: group?.title,
    title: displayItem.title,
    total: overview.total
  };
  return {
    credits: overview.credits,
    displayItem,
    facts,
    isGame: false,
    loading: overview.loading,
    latest: visibleRecords[0] ?? null,
    seasonOptions: [],
    // Creating another season record starts from the latest series record.
    seriesRecord: sortRecords(records.filter((record) => record.scope.season_number === null))[0] ?? null,
    visibleRecords,
    visibleEvents: events.filter((event) => visibleRecords.some((record) => record.id === event.record.id))
  };
}

export function createCatalogSeasonModel({ seasonData, ...input }: Parameters<typeof createCatalogDetailModel>[0] & {
  seasonData: SeasonData;
}) {
  const base = createCatalogDetailModel(input);
  const group = seasonData.detail ?? seasonData.listed;
  const overview = seasonOverview(input.result.title, input.result.images.poster.url, base.enrichedResult.catalog, seasonData);
  return {
    ...base,
    displayCatalog: overview.catalog,
    credits: overview.credits,
    displayTitle: overview.title,
    loading: overview.loading,
    posterUrl: overview.posterUrl,
    rows: getCatalogDetailRows({ ...base.enrichedResult, catalog: overview.catalog, release_year: overview.year, total: overview.total, season_title: group?.title }, input.preferences)
  };
}
