import { CharacterSection } from "./CharacterSection";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowLeft, faImages, faListUl, faPenToSquare, faPlus, faRotate } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { getRecordSectionLabel, sortTrackingEntries } from "../../lib/librarySelectors";
import { getGenreLabels, getStatusLabel, relatedToSearchResult } from "../../lib/mediaDefinitions";
import { hasGameTimeToBeat, GameTimeToBeatSection, HeroScoreSummary, MediaHero, SynopsisDialog } from "./MediaOverview";
import { TrackingEditDialog } from "../tracking/TrackingDialogs";
import { ActivityHistoryDialog } from "../tracking/TrackingActivityDialogs";
import type { LibraryItem } from "../../types/library";
import type { LinkedMedia, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, DetailSkeleton, IconButton, Notice } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { LibraryDetailAside } from "./LibraryDetailAside";
import { LibraryRecordsSection } from "./LibraryRecordsSection";
import { LibraryStructureSection } from "./LibraryStructureSection";
import { MediaArtworkDialog } from "./MediaArtworkDialog";
import { AddToListDialog } from "../lists/AddToListDialog";
import { createLibraryDetailModel } from "./detailModels";
import { useLibraryDetailData } from "./useDetailData";

export function DetailScreen({
  entryId,
  initialSeason,
  onEntryChanged,
  onOpenCatalog,
  onSeasonChanged,
  preferences
}: {
  entryId: number;
  initialSeason?: string;
  onEntryChanged: (nextEntry: LibraryItem | null) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onSeasonChanged: (season?: string, preserveScroll?: boolean) => void;
  preferences: UserPreferences;
}) {
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [artworkOpen, setArtworkOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LibraryItem | null>(null);
  const [editingFocus, setEditingFocus] = useState<"score" | null>(null);
  const [creatingRecord, setCreatingRecord] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const openRelated = (related: LinkedMedia, provider: string) =>
    onOpenCatalog(relatedToSearchResult(related, provider));
  const openTrackingEditor = (entry: LibraryItem, focus: "score" | null = null) => {
    setEditingFocus(focus);
    setEditingEntry(entry);
  };
  const closeTrackingEditor = () => {
    setEditingEntry(null);
    setEditingFocus(null);
  };
  const {
    baseQuery: baseStructureQuery,
    eventsQuery,
    groupQuery: seasonStructureQuery,
    itemQuery,
    refreshMutation,
    requestedQuery: requestedStructure,
    selectedGroup: effectiveGroup,
    structure,
    trackingsQuery
  } = useLibraryDetailData(entryId, initialSeason, activityOpen);

  useEffect(() => {
    setActivityOpen(false);
  }, [entryId, initialSeason]);

  const item = itemQuery.data;
  const requestedSeasonNumber =
    initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item?.media_type === "tv" && requestedSeasonNumber !== null;

  if (itemQuery.isLoading) {
    return <DetailSkeleton />;
  }

  if (itemQuery.error || !item) {
    return (
      <section className="pageScreen">
        <Notice state="error">{itemQuery.error?.message ?? "상세 정보를 불러오지 못했습니다."}</Notice>
      </section>
    );
  }

  if (isSeasonDetail && !requestedStructure.data) {
    if (requestedStructure.isError) {
      return (
        <section className="pageScreen">
          <Notice state="error">{requestedStructure.error.message || "시즌 정보를 불러오지 못했습니다"}</Notice>
          <ActionButton onClick={() => onSeasonChanged()} type="button">
            <FontAwesomeIcon icon={faArrowLeft} />
            시즌 목록
          </ActionButton>
          <ActionButton onClick={() => requestedStructure.refetch()} type="button">
            다시 시도
          </ActionButton>
        </section>
      );
    }
    return <DetailSkeleton />;
  }
  if (isSeasonDetail && trackingsQuery.isLoading) return <DetailSkeleton />;
  if (isSeasonDetail && requestedStructure.data?.selected_group !== effectiveGroup) {
    return (
      <section className="pageScreen">
        <Notice state="error">해당 시즌 정보를 찾지 못했습니다.</Notice>
        <ActionButton onClick={() => onSeasonChanged()}>
          <FontAwesomeIcon icon={faArrowLeft} />
          시즌 목록
        </ActionButton>
      </section>
    );
  }
  const model = createLibraryDetailModel({
    baseStructureLoading: baseStructureQuery.isLoading,
    effectiveGroup,
    events: eventsQuery.data ?? [],
    initialSeason,
    item,
    structure,
    trackings: trackingsQuery.data ?? []
  });
  const {
    credits,
    displayItem: seasonMetadata,
    isGame,
    latest,
    seasonMetadataLoading,
    seasonOptions: tvSeasonOptions,
    visibleEvents,
    visibleRecords
  } = model;
  const hasTimeToBeat = item.media_type === "game" && hasGameTimeToBeat(item.catalog.game);
  const handleDeleted = (deletedIds: number[]) => {
    if (!deletedIds.includes(entryId)) return;
    const remaining = sortTrackingEntries(
      (trackingsQuery.data ?? []).filter((entry) => entry.season_number === null && !deletedIds.includes(entry.id))
    );
    onEntryChanged(remaining[0] ?? null);
  };
  return (
    <section className="detailScreen">
      <MediaHero
        actions={
          <>
            {isSeasonDetail && (
              <ActionButton onClick={() => onSeasonChanged()} size="large">
                <FontAwesomeIcon icon={faArrowLeft} />
                시즌 목록
              </ActionButton>
            )}
            {latest ? (
              <StatusControls entry={latest} onEdit={() => openTrackingEditor(latest)} />
            ) : (
              isSeasonDetail && (
                <ActionButton onClick={() => setCreatingRecord(true)} type="button">
                  <FontAwesomeIcon icon={faPlus} />
                  기록 추가
                </ActionButton>
              )
            )}
            <IconButton
              className="libraryAddToListButton"
              label="리스트에 추가"
              onClick={() => setAddingToList(true)}
              title="리스트에 추가"
            >
              <FontAwesomeIcon icon={faListUl} />
            </IconButton>
            {!isSeasonDetail && (
              <IconButton
                className="artworkEditButton"
                label="포스터와 배경 이미지 변경"
                onClick={() => setArtworkOpen(true)}
                title="이미지 변경"
              >
                <FontAwesomeIcon icon={faImages} />
              </IconButton>
            )}
            {item.supports_details && (
              <IconButton
                className="metadataRefreshButton"
                label="작품 정보 새로 고침"
                loading={refreshMutation.isPending}
                loadingLabel="작품 정보 새로 고침 중"
                onClick={() => refreshMutation.mutate()}
                title="작품 정보 새로 고침"
              >
                <FontAwesomeIcon icon={faRotate} />
              </IconButton>
            )}
          </>
        }
        artworkPointColor={isSeasonDetail ? undefined : item.artwork_point_color}
        backdrop={{ url: seasonMetadata.backdrop_url, focusX: seasonMetadata.backdrop_focus_x, focusY: seasonMetadata.backdrop_focus_y }}
        description={seasonMetadata.catalog.overview?.description ?? ""}
        genres={getGenreLabels(item.provider, seasonMetadata.catalog.overview?.genres)}
        originalTitle={item.original_title}
        posterUrl={seasonMetadata.poster_url}
        scoreSummary={
          <HeroScoreSummary
            item={seasonMetadata}
            personalScore={latest?.score ?? null}
            onPersonalScoreClick={latest ? () => openTrackingEditor(latest, "score") : undefined}
          />
        }
        title={seasonMetadata.title}
        onReadMore={() => setSynopsisOpen(true)}
      />
      <div
        className={`detailBody libraryDetailBody${isGame ? " isGameDetail" : ""}${hasTimeToBeat ? " hasTimeToBeat" : ""}`}
        data-testid="detail-layout"
      >
        <div className={`detailPrimary${hasTimeToBeat ? " hasTimeToBeat" : ""}`}>
          <LibraryRecordsSection
            createDisabled={item.media_type === "tv" && !isSeasonDetail && !tvSeasonOptions.length}
            error={trackingsQuery.error?.message}
            isGame={isGame}
            item={item}
            preferences={preferences}
            records={visibleRecords}
            onCreate={() => setCreatingRecord(true)}
            onEdit={openTrackingEditor}
            onOpenActivity={() => setActivityOpen(true)}
          />

          {hasTimeToBeat && <GameTimeToBeatSection game={item.catalog.game} />}
          {!!(credits.character_participations.items.length || credits.performances.items.length) && (
            <CharacterSection
              credits={credits}
              mediaProviderId={item.provider_id}
              mediaType={item.media_type}
              onOpenRelated={openRelated}
              preferences={preferences}
            />
          )}
        </div>

        <LibraryDetailAside
          item={item}
          loading={seasonMetadataLoading}
          metadata={seasonMetadata}
          preferences={preferences}
        />
      </div>
      <LibraryStructureSection
        error={baseStructureQuery.error?.message ?? seasonStructureQuery.error?.message}
        fetching={seasonStructureQuery.isFetching}
        item={item}
        loading={baseStructureQuery.isLoading}
        preferences={preferences}
        seasonDetail={isSeasonDetail}
        seasonNumber={requestedSeasonNumber}
        seasonTrackings={trackingsQuery.data ?? []}
        selectedGroup={effectiveGroup}
        structure={structure}
        onOpenRelated={openRelated}
        onOpenSeason={onSeasonChanged}
      />
      <DialogPresence>{synopsisOpen && (
        <SynopsisDialog
          description={seasonMetadata.catalog.overview?.description ?? ""}
          title={seasonMetadata.title}
          onClose={() => setSynopsisOpen(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{activityOpen && (
        <ActivityHistoryDialog
          error={eventsQuery.error?.message}
          events={visibleEvents}
          item={seasonMetadata}
          loading={eventsQuery.isLoading}
          preferences={preferences}
          onClose={() => setActivityOpen(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{artworkOpen && <MediaArtworkDialog item={item} onClose={() => setArtworkOpen(false)} />}</DialogPresence>
      <DialogPresence>{addingToList && (
        <AddToListDialog
          target={{ kind: "library", mediaId: item.media_id }}
          onClose={() => setAddingToList(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{editingEntry && (
        <TrackingEditDialog
          entry={editingEntry}
          initialFocus={editingFocus}
          preferences={preferences}
          onClose={closeTrackingEditor}
          onDeleted={handleDeleted}
        />
      )}</DialogPresence>
      <DialogPresence>{creatingRecord && (
        <TrackingEditDialog
          createNew
          entry={latest ?? seasonMetadata}
          parentEntryId={isSeasonDetail ? item.id : undefined}
          preferences={preferences}
          seasonOptions={tvSeasonOptions}
          onClose={() => setCreatingRecord(false)}
          onDeleted={handleDeleted}
          onSaved={isSeasonDetail || item.media_type === "tv" ? undefined : onEntryChanged}
        />
      )}</DialogPresence>
    </section>
  );
}

function StatusControls({ entry, onEdit }: { entry: LibraryItem; onEdit: () => void }) {
  const label = `최근 ${getRecordSectionLabel(entry.media_type)} 수정`;
  return (
    <button aria-label={label} className={`heroStatus status-${entry.status}`} onClick={onEdit} type="button">
      {getStatusLabel(entry.status)}
      <FontAwesomeIcon icon={faPenToSquare} />
    </button>
  );
}
