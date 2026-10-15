import { DetailSkeleton } from "./DetailSkeleton";
import { CharacterSection } from "./CharacterSection";
import { hasCredits } from "./characterPresentation";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowLeft, faImages, faListUl, faPenToSquare, faPlus, faRotate } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { getRecordSectionLabel } from "../../lib/librarySelectors";
import { getStatusLabel, summaryToSearchResult } from "../../lib/mediaDefinitions";
import { hasGameTimeToBeat, GameTimeToBeatSection, HeroScoreSummary, MediaHero, SynopsisDialog } from "./MediaOverview";
import { TrackingEditDialog } from "../tracking/TrackingDialogs";
import { ActivityHistoryDialog } from "../tracking/TrackingActivityDialogs";
import type { TrackingChange, TrackingRecord } from "../../types/library";
import type { ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, IconButton, Notice } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { LibraryDetailAside } from "./LibraryDetailAside";
import { LibraryRecordsSection } from "./LibraryRecordsSection";
import { LibraryStructureSection } from "./LibraryStructureSection";
import { MediaArtworkDialog } from "./MediaArtworkDialog";
import { AddToListDialog } from "../lists/AddToListDialog";
import { createLibraryDetailModel } from "./detailModels";
import { useLibraryDetailData } from "./useDetailData";
import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import statusStyles from "./tracking-status.module.css";

export function DetailScreen({
  initialSeason,
  mediaId,
  onOpenCatalog,
  onRemoved,
  onSeasonChanged,
  preferences
}: {
  initialSeason?: string;
  mediaId: number;
  // The last series record of the work was deleted, so it left the library.
  onRemoved: () => void;
  onOpenCatalog: (result: SearchResult) => void;
  onSeasonChanged: (season?: string, preserveScroll?: boolean) => void;
  preferences: UserPreferences;
}) {
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [artworkOpen, setArtworkOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TrackingRecord | null>(null);
  const [editingFocus, setEditingFocus] = useState<"score" | null>(null);
  const [creatingRecord, setCreatingRecord] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const openRelated = (work: ItemSummary) => onOpenCatalog(summaryToSearchResult(work));
  const openTrackingEditor = (entry: TrackingRecord, focus: "score" | null = null) => {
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
  } = useLibraryDetailData(mediaId, initialSeason, activityOpen);

  useEffect(() => {
    setActivityOpen(false);
  }, [mediaId, initialSeason]);

  const item = itemQuery.data;
  const requestedSeasonNumber =
    initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item?.media_type === "tv" && requestedSeasonNumber !== null;

  if (itemQuery.isLoading || trackingsQuery.isLoading) {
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
    records: trackingsQuery.data ?? [],
    structure
  });
  const {
    credits,
    displayItem: seasonMetadata,
    isGame,
    facts,
    latest,
    seasonMetadataLoading,
    seriesRecord,
    seasonOptions: tvSeasonOptions,
    visibleEvents,
    visibleRecords
  } = model;
  const hasTimeToBeat = item.media_type === "game" && hasGameTimeToBeat(item.catalog.game);
  const handleDeleted = (change: TrackingChange) => {
    if (!change.trackings.some((record) => record.scope.season_number === null)) onRemoved();
  };
  return (
    <section className={detailStyles.screen}>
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
              <StatusControls mediaType={item.media_type} record={latest} onEdit={() => openTrackingEditor(latest)} />
            ) : (
              isSeasonDetail && (
                <ActionButton onClick={() => setCreatingRecord(true)} type="button">
                  <FontAwesomeIcon icon={faPlus} />
                  기록 추가
                </ActionButton>
              )
            )}
            <IconButton
              className={heroStyles.libraryAddToListButton}
              label="리스트에 추가"
              onClick={() => setAddingToList(true)}
              title="리스트에 추가"
            >
              <FontAwesomeIcon icon={faListUl} />
            </IconButton>
            {!isSeasonDetail && (
              <IconButton
                className={heroStyles.artworkEditButton}
                label="포스터와 배경 이미지 변경"
                onClick={() => setArtworkOpen(true)}
                title="이미지 변경"
              >
                <FontAwesomeIcon icon={faImages} />
              </IconButton>
            )}
            {item.source.supports_refresh && (
              <IconButton
                className={heroStyles.metadataRefreshButton}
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
        artworkPointColor={isSeasonDetail ? undefined : item.images.point_color}
        backdrop={{ url: item.images.backdrop.url, focusX: item.images.backdrop.focus.x, focusY: item.images.backdrop.focus.y }}
        description={seasonMetadata.catalog.overview?.description ?? ""}
        genres={seasonMetadata.catalog.overview?.genres ?? []}
        originalTitle={item.original_title}
        posterUrl={seasonMetadata.images.poster.url}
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
        className={cx(detailStyles.body, detailStyles.libraryDetailBody, isGame ? detailStyles.isGameDetail : "", hasTimeToBeat ? detailStyles.hasTimeToBeat : "")}
      >
        <div className={cx(detailStyles.primary, hasTimeToBeat ? detailStyles.hasTimeToBeat : "")}>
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
          {hasCredits(credits) && (
            <CharacterSection
              credits={credits}
              onOpenRelated={openRelated}
              preferences={preferences}
              source={{ kind: "library", mediaId: item.id, work: item.source }}
            />
          )}
        </div>

        <LibraryDetailAside
          facts={facts}
          item={item}
          loading={seasonMetadataLoading}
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
        seriesRecordId={seriesRecord?.id ?? null}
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
          target={{ kind: "library", mediaId: item.id }}
          onClose={() => setAddingToList(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{editingEntry && (
        <TrackingEditDialog
          initialFocus={editingFocus}
          item={item}
          preferences={preferences}
          record={editingEntry}
          onClose={closeTrackingEditor}
          onDeleted={handleDeleted}
        />
      )}</DialogPresence>
      <DialogPresence>{creatingRecord && (
        <TrackingEditDialog
          createNew
          initialTotal={isSeasonDetail ? facts.total : null}
          item={item}
          parentEntryId={seriesRecord?.id}
          preferences={preferences}
          record={latest}
          seasonNumber={isSeasonDetail ? requestedSeasonNumber : null}
          seasonOptions={tvSeasonOptions}
          onClose={() => setCreatingRecord(false)}
          onDeleted={handleDeleted}
        />
      )}</DialogPresence>
    </section>
  );
}

function StatusControls({ mediaType, onEdit, record }: { mediaType: string; onEdit: () => void; record: TrackingRecord }) {
  const label = `최근 ${getRecordSectionLabel(mediaType)} 수정`;
  return (
    <button aria-label={label} className={cx(heroStyles.status, statusStyles[record.status])} onClick={onEdit} type="button">
      {getStatusLabel(record.status)}
      <FontAwesomeIcon icon={faPenToSquare} />
    </button>
  );
}
