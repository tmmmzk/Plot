import { type Translate } from "../../i18n";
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
  const overview = seasonOverview(item.title, item.images.poster.url, item.images.point_color, item.catalog, seasonData);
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
    pointColor: overview.pointColor,
    seasonOptions: [],
    // Creating another season record starts from the latest series record.
    seriesRecord: sortRecords(records.filter((record) => record.scope.season_number === null))[0] ?? null,
    visibleRecords,
    visibleEvents: events.filter((event) => visibleRecords.some((record) => record.id === event.record.id))
  };
}

export function createCatalogSeasonModel(t: Translate, { detailFailed, seasonData, ...input }: Parameters<typeof createCatalogDetailModel>[1] & {
  // The work's details failed, so the series' colour is known to be missing rather than on its way.
  detailFailed: boolean;
  seasonData: SeasonData;
}) {
  const base = createCatalogDetailModel(t, input);
  const seriesPointColor = input.detail?.images.point_color ?? (detailFailed ? "" : null);
  const overview = seasonOverview(input.result.title, input.result.images.poster.url, seriesPointColor, base.enrichedResult.catalog, seasonData);
  return {
    ...base,
    displayCatalog: overview.catalog,
    credits: overview.credits,
    displayTitle: overview.title,
    loading: overview.loading,
    pointColor: overview.pointColor,
    posterUrl: overview.posterUrl,
    rows: getCatalogDetailRows(t, { ...base.enrichedResult, catalog: overview.catalog, release_year: overview.year, total: overview.total }, input.preferences)
  };
}
