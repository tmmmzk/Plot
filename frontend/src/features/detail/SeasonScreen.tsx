import { useT } from "../../i18n";
import { useState } from "react";

import { LoadError, Notice, PageScreen } from "../../components/ui";
import { summaryToSearchResult } from "../../lib/mediaDefinitions";
import type { LibraryItem, LibraryRecord } from "../../types/library";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { CatalogDetailContent } from "./CatalogDetailContent";
import { CatalogStructureSection } from "./CatalogStructureSection";
import { libraryDetailLoading, seasonDetailLoading } from "./detailModels";
import { LibraryDetailContent } from "./LibraryDetailContent";
import { SeasonNavigation } from "./SeasonNavigation";
import { SeasonEpisodesSection } from "./SeasonEpisodesSection";
import { createCatalogSeasonModel, createLibrarySeasonModel } from "./seasonModels";
import { seasonData } from "./seasonOverview";
import { useCatalogDetailData, useLibraryDetailData } from "./useDetailData";

type SeasonScreenProps = {
  target: { kind: "library"; work: LibraryItem } | { kind: "catalog"; result: SearchResult };
  season: string;
  preferences: UserPreferences;
  onSeasonChanged: (season: string) => void;
  onOpenSeries: () => void;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord, replace?: boolean) => void;
  onRemoved: () => void;
};

// Moving between seasons keeps the page: the work, its records and its list of seasons stay, and only what
// belongs to the season waits for it.
export function SeasonScreen({ target, ...props }: SeasonScreenProps) {
  return target.kind === "library"
    ? <LibrarySeasonScreen {...props} work={target.work} />
    : <CatalogSeasonScreen {...props} result={target.result} />;
}

function SeasonListError({ message, onRetry }: { message?: string; onRetry: () => void }) {
  const t = useT();
  return (
    <PageScreen>
      <LoadError message={message || t("detail.season.failed")} onRetry={onRetry} />
    </PageScreen>
  );
}

function SeasonNotFound() {
  const t = useT();
  return <PageScreen><Notice state="error">{t("detail.season.notFound")}</Notice></PageScreen>;
}

function LibrarySeasonScreen({ onOpenCatalog, onOpenSeries, onRemoved, onSeasonChanged, preferences, season, work }: Omit<SeasonScreenProps, "target"> & { work: LibraryItem }) {
  const t = useT();
  const [activityOpen, setActivityOpen] = useState(false);
  const data = useLibraryDetailData(work, season, activityOpen);
  const { baseQuery, eventsQuery, groupCreditsQuery, groupQuery, itemQuery, requestedQuery, selectedGroup, structure, trackingsQuery } = data;
  const item = itemQuery.data;
  if (itemQuery.error || !item) {
    return <PageScreen><LoadError disabled={itemQuery.isFetching} message={itemQuery.error?.message ?? t("detail.loading.failed")} onRetry={() => void itemQuery.refetch()} /></PageScreen>;
  }
  const current = seasonData(structure, requestedQuery, groupCreditsQuery, season);
  if (!structure && requestedQuery.isError && baseQuery.isError) {
    return <SeasonListError message={requestedQuery.error?.message} onRetry={() => { void baseQuery.refetch(); void requestedQuery.refetch(); }} />;
  }
  if (structure && !current.listed) return <SeasonNotFound />;
  const model = createLibrarySeasonModel({ item, records: trackingsQuery.data ?? [], events: eventsQuery.data ?? [], seasonData: current, season });
  const number = Number(season);
  return (
    <LibraryDetailContent
      activityOpen={activityOpen} onActivityOpenChange={setActivityOpen}
      artworkEditable={false}
      headingContent={<SeasonNavigation groups={structure?.groups ?? []} onChange={onSeasonChanged} season={season} workTitles={[item.title, item.original_title]} />}
      createDisabled={false} createWhenEmpty creditGroup={season} data={data} item={item} model={model}
      loading={libraryDetailLoading(item, { details: itemQuery.isPlaceholderData, records: trackingsQuery.isPending, season: model.loading })}
      onOpenCatalog={onOpenCatalog} onOpenSeries={onOpenSeries} onRemoved={onRemoved} preferences={preferences}
      recordCreation={{ parentEntryId: model.seriesRecord?.id, initialTotal: model.facts.total, seasonNumber: number }}
    >
      <SeasonEpisodesSection
        error={requestedQuery.error?.message ?? (structure ? undefined : baseQuery.error?.message)}
        fetching={groupQuery.isFetching && current.items !== undefined} item={item} items={current.items}
        onRetry={() => void requestedQuery.refetch()} preferences={preferences} seasonNumber={number} selectedGroup={selectedGroup}
        seriesRecordId={model.seriesRecord?.id ?? null} structure={structure}
        onOpenRelated={(work) => onOpenCatalog(summaryToSearchResult(work))}
      />
    </LibraryDetailContent>
  );
}

function CatalogSeasonScreen({ onOpenCatalog, onOpenDetail, onOpenSeries, onSeasonChanged, preferences, result, season }: Omit<SeasonScreenProps, "target"> & { result: SearchResult }) {
  const t = useT();
  const { baseQuery, detailQuery, groupCreditsQuery, requestedQuery, structure } = useCatalogDetailData(result, season);
  const current = seasonData(structure, requestedQuery, groupCreditsQuery, season);
  const model = createCatalogSeasonModel(t, { detail: detailQuery.data, detailFailed: detailQuery.isError, preferences, result, seasonData: current });
  if (!structure && requestedQuery.isError && baseQuery.isError) {
    return <SeasonListError message={requestedQuery.error?.message} onRetry={() => { void baseQuery.refetch(); void requestedQuery.refetch(); }} />;
  }
  if (structure && !current.listed) return <SeasonNotFound />;
  return (
    <CatalogDetailContent addLabel={t("detail.season.addSeries")} artworkPointColor={model.pointColor} creditGroup={season}
      headingContent={<SeasonNavigation groups={structure?.groups ?? []} onChange={onSeasonChanged} season={season}
        workTitles={[result.title, model.enrichedResult.original_title]} />}
      error={detailQuery.error?.message} loading={detailQuery.isLoading ? seasonDetailLoading(model.loading) : model.loading}
      model={model} onOpenCatalog={onOpenCatalog} onOpenDetail={onOpenDetail} onOpenSeries={onOpenSeries} onRetry={() => void detailQuery.refetch()} retrying={detailQuery.isFetching}
      preferences={preferences} result={result}
    >
      {(openRelated) => <CatalogStructureSection error={requestedQuery.error?.message} items={current.items} loading={!structure}
        onRetry={() => void requestedQuery.refetch()} retrying={requestedQuery.isFetching}
        mediaType={result.media_type} posterUrl={result.images.poster.url} preferences={preferences}
        season={season} structure={structure} workTitles={[result.title, model.enrichedResult.original_title]} onOpenRelated={openRelated} />}
    </CatalogDetailContent>
  );
}
