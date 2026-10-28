import { CharacterSection, CharacterSectionSkeleton } from "./CharacterSection";
import { hasCredits } from "./characterPresentation";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faImages, faListUl, faPenToSquare, faPlus, faRotate } from "@fortawesome/free-solid-svg-icons";
import { type ComponentProps, type ReactNode, useState } from "react";

import { getRecordSectionLabel } from "../../lib/librarySelectors";
import { getStatusLabel, summaryToSearchResult } from "../../lib/mediaDefinitions";
import { hasGameTimeToBeat, GameTimeToBeatSection, HeroScoreSummary, MediaHero, SynopsisDialog } from "./MediaOverview";
import { TrackingEditDialog } from "../tracking/TrackingDialogs";
import { ActivityHistoryDialog } from "../tracking/TrackingActivityDialogs";
import type { MediaItem, TrackingChange, TrackingRecord } from "../../types/library";
import type { ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, IconButton } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ScoreCardsSkeleton } from "./DetailSkeleton";
import { LibraryDetailAside } from "./LibraryDetailAside";
import { LibraryRecordsSection } from "./LibraryRecordsSection";
import { MediaArtworkDialog } from "./MediaArtworkDialog";
import { PersonalScoreCard } from "./PersonalScoreCard";
import { AddToListDialog } from "../lists/AddToListDialog";
import type { createLibraryDetailModel } from "./detailModels";
import type { SeasonLoading } from "./seasonOverview";
import type { useLibraryDetailData } from "./useDetailData";
import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import statusStyles from "./tracking-status.module.css";

// Shared presentation; the work and season pages own their queries, models and structure sections.
export function LibraryDetailContent({
  activityOpen,
  onActivityOpenChange,
  artworkEditable = true,
  artworkPointColor,
  headingContent,
  children,
  onOpenSeries,
  creditGroup,
  createDisabled,
  createWhenEmpty = false,
  data,
  item,
  loading,
  model,
  onOpenCatalog,
  onRemoved,
  preferences,
  recordCreation
}: {
  activityOpen: boolean;
  onActivityOpenChange: (open: boolean) => void;
  artworkEditable?: boolean;
  artworkPointColor?: string;
  headingContent?: ReactNode;
  // A season page opens its series from the title.
  onOpenSeries?: () => void;
  children: ReactNode;
  // A season page's season, whose own cast the full list reads.
  creditGroup?: string;
  createDisabled: boolean;
  createWhenEmpty?: boolean;
  data: Pick<ReturnType<typeof useLibraryDetailData>, "eventsQuery" | "refreshMutation" | "trackingsQuery">;
  item: MediaItem;
  // A season page's parts that wait for that season.
  loading?: SeasonLoading;
  model: ReturnType<typeof createLibraryDetailModel>;
  onOpenCatalog: (result: SearchResult) => void;
  onRemoved: () => void;
  preferences: UserPreferences;
  recordCreation: Pick<ComponentProps<typeof TrackingEditDialog>, "parentEntryId" | "initialTotal" | "seasonNumber" | "seasonOptions">;
}) {
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [artworkOpen, setArtworkOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TrackingRecord | null>(null);
  const [creatingRecord, setCreatingRecord] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const openRelated = (work: ItemSummary) => onOpenCatalog(summaryToSearchResult(work));
  const openTrackingEditor = (entry: TrackingRecord) => setEditingEntry(entry);
  const closeTrackingEditor = () => setEditingEntry(null);
  const { eventsQuery, refreshMutation, trackingsQuery } = data;
  const {
    credits,
    displayItem,
    isGame,
    facts,
    latest,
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
            {latest ? (
              <StatusControls mediaType={item.media_type} record={latest} onEdit={() => openTrackingEditor(latest)} />
            ) : (
              createWhenEmpty && (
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
            {artworkEditable && (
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
        artworkPointColor={artworkPointColor}
        backdrop={{ url: item.images.backdrop.url, focusX: item.images.backdrop.focus.x, focusY: item.images.backdrop.focus.y }}
        description={displayItem.catalog.overview?.description ?? ""}
        genres={displayItem.catalog.overview?.genres ?? []}
        headingContent={headingContent}
        loading={loading}
        onOpenTitle={onOpenSeries}
        originalTitle={item.original_title}
        posterUrl={displayItem.images.poster.url}
        scoreSummary={loading?.score ? <ScoreCardsSkeleton count={2} /> : (
          <HeroScoreSummary item={displayItem}>
            <PersonalScoreCard record={latest} />
          </HeroScoreSummary>
        )}
        title={displayItem.title}
        onReadMore={() => setSynopsisOpen(true)}
      />
      <div
        className={cx(detailStyles.body, detailStyles.libraryDetailBody, isGame ? detailStyles.isGameDetail : "", hasTimeToBeat ? detailStyles.hasTimeToBeat : "")}
      >
        <div className={cx(detailStyles.primary, hasTimeToBeat ? detailStyles.hasTimeToBeat : "")}>
          <LibraryRecordsSection
            createDisabled={createDisabled}
            error={trackingsQuery.error?.message}
            isGame={isGame}
            item={item}
            preferences={preferences}
            records={visibleRecords}
            onCreate={() => setCreatingRecord(true)}
            onEdit={openTrackingEditor}
            onOpenActivity={() => onActivityOpenChange(true)}
          />

          {hasTimeToBeat && <GameTimeToBeatSection game={item.catalog.game} />}
          {loading?.cast ? <CharacterSectionSkeleton /> : hasCredits(credits) && (
            <CharacterSection
              credits={credits}
              onOpenRelated={openRelated}
              preferences={preferences}
              source={{ kind: "library", mediaId: item.id, work: item.source, group: creditGroup }}
            />
          )}
        </div>

        <LibraryDetailAside
          facts={facts}
          item={item}
          loading={!!loading?.facts}
          preferences={preferences}
        />
      </div>
      {children}
      <DialogPresence>{synopsisOpen && (
        <SynopsisDialog
          description={displayItem.catalog.overview?.description ?? ""}
          title={displayItem.title}
          onClose={() => setSynopsisOpen(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{activityOpen && (
        <ActivityHistoryDialog
          error={eventsQuery.error?.message}
          events={visibleEvents}
          item={displayItem}
          loading={eventsQuery.isLoading}
          preferences={preferences}
          onClose={() => onActivityOpenChange(false)}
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
          item={item}
          preferences={preferences}
          record={latest}
          {...recordCreation}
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
