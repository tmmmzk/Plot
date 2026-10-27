import { faArrowLeft } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";

import { ActionButton, Notice, PageScreen } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { summaryToSearchResult } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { CatalogDetailContent } from "./CatalogDetailContent";
import { CatalogStructureSection } from "./CatalogStructureSection";
import { DetailSkeleton } from "./DetailSkeleton";
import { LibraryDetailContent } from "./LibraryDetailContent";
import { SeasonNavigation } from "./SeasonNavigation";
import { SeasonEpisodesSection } from "./SeasonEpisodesSection";
import { createCatalogSeasonModel, createLibrarySeasonModel } from "./seasonModels";
import { useCatalogDetailData, useLibraryDetailData } from "./useDetailData";

type SeasonScreenProps = {
  target: { kind: "library"; mediaId: number } | { kind: "catalog"; result: SearchResult };
  season: string;
  library: LibraryRecord[];
  preferences: UserPreferences;
  onBack: () => void;
  onSeasonChanged: (season: string) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord) => void;
  onRemoved: () => void;
};

export function SeasonScreen({ target, ...props }: SeasonScreenProps) {
  return target.kind === "library"
    ? <LibrarySeasonScreen {...props} mediaId={target.mediaId} />
    : <CatalogSeasonScreen {...props} result={target.result} />;
}

function SeasonBackButton({ onBack }: { onBack: () => void }) {
  return <ActionButton onClick={onBack} size="large"><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>;
}

function LibrarySeasonScreen({ mediaId, onBack, onOpenCatalog, onRemoved, onSeasonChanged, preferences, season }: Omit<SeasonScreenProps, "target"> & { mediaId: number }) {
  const [activityOpen, setActivityOpen] = useState(false);
  const data = useLibraryDetailData(mediaId, season, activityOpen);
  const { baseQuery, eventsQuery, groupQuery, itemQuery, requestedQuery, selectedGroup, structure, trackingsQuery } = data;
  const item = itemQuery.data;
  if (itemQuery.isLoading || trackingsQuery.isLoading) return <DetailSkeleton season />;
  if (itemQuery.error || !item) {
    return <PageScreen><Notice state="error">{itemQuery.error?.message ?? "상세 정보를 불러오지 못했습니다."}</Notice></PageScreen>;
  }
  if (!requestedQuery.data) {
    if (requestedQuery.isError) {
      return (
        <PageScreen>
          <Notice state="error">{requestedQuery.error.message || "시즌 정보를 불러오지 못했습니다"}</Notice>
          <ActionButton onClick={onBack} type="button"><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>
          <ActionButton onClick={() => requestedQuery.refetch()} type="button">다시 시도</ActionButton>
        </PageScreen>
      );
    }
    return <DetailSkeleton season />;
  }
  if (requestedQuery.data.selected_group !== selectedGroup) {
    return (
      <PageScreen>
        <Notice state="error">해당 시즌 정보를 찾지 못했습니다.</Notice>
        <ActionButton onClick={onBack}><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>
      </PageScreen>
    );
  }
  const model = createLibrarySeasonModel({ item, records: trackingsQuery.data ?? [], events: eventsQuery.data ?? [], structure, season });
  const number = Number(season);
  return (
    <LibraryDetailContent
      activityOpen={activityOpen} onActivityOpenChange={setActivityOpen}
      artworkEditable={false} backAction={<SeasonBackButton onBack={onBack} />}
      headingContent={<SeasonNavigation groups={structure?.groups ?? []} onChange={onSeasonChanged} season={season} />}
      createDisabled={false} createWhenEmpty data={data} item={item} model={model}
      metadataLoading={baseQuery.isLoading && !structure?.groups.some((group) => group.id === selectedGroup)}
      onOpenCatalog={onOpenCatalog} onRemoved={onRemoved} preferences={preferences}
      recordCreation={{ parentEntryId: model.seriesRecord?.id, initialTotal: model.facts.total, seasonNumber: number }}
    >
      <SeasonEpisodesSection
        error={baseQuery.error?.message ?? groupQuery.error?.message}
        fetching={groupQuery.isFetching} item={item} loading={baseQuery.isLoading}
        preferences={preferences} seasonNumber={number} selectedGroup={selectedGroup}
        seriesRecordId={model.seriesRecord?.id ?? null} structure={structure}
        onOpenRelated={(work) => onOpenCatalog(summaryToSearchResult(work))}
      />
    </LibraryDetailContent>
  );
}

function CatalogSeasonScreen({ library, onBack, onOpenCatalog, onOpenDetail, onSeasonChanged, preferences, result, season }: Omit<SeasonScreenProps, "target"> & { result: SearchResult }) {
  const { detailQuery, structureQuery } = useCatalogDetailData(result, season);
  const model = createCatalogSeasonModel({ detail: detailQuery.data, library, preferences, result, structure: structureQuery.data, season });
  if (detailQuery.isLoading) return <DetailSkeleton variant="catalog" season />;
  return (
    <CatalogDetailContent addLabel="시리즈 추가" backAction={<SeasonBackButton onBack={onBack} />}
      headingContent={<SeasonNavigation groups={structureQuery.data?.groups ?? []} onChange={onSeasonChanged} season={season} />}
      error={detailQuery.error?.message} model={model} onOpenCatalog={onOpenCatalog} onOpenDetail={onOpenDetail}
      preferences={preferences} result={result}
    >
      {(openRelated) => <CatalogStructureSection error={structureQuery.error?.message} loading={structureQuery.isLoading}
        mediaType={result.media_type} posterUrl={result.images.poster.url} preferences={preferences}
        season={season} structure={structureQuery.data} onOpenRelated={openRelated} />}
    </CatalogDetailContent>
  );
}
