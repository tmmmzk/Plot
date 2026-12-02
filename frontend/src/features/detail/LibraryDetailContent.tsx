import { useT } from "../../i18n";
import { CharacterSection, CharacterSectionSkeleton } from "./CharacterSection";
import { expectedCreditKind, hasCredits } from "./characterPresentation";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faImages, faListUl, faPenToSquare, faPlus, faRotate } from "@fortawesome/free-solid-svg-icons";
import { type ComponentProps, type ReactNode, useState } from "react";

import { getRecordSectionLabel } from "../../lib/librarySelectors";
import { getStatusLabel, summaryToSearchResult } from "../../lib/mediaDefinitions";
import { hasGameTimeToBeat, GameTimeToBeatSection, HeroScoreSummary, MediaHero, SynopsisDialog } from "./MediaOverview";
import { TrackingEditDialog } from "../tracking/TrackingDialogs";
import { ActivityHistoryDialog } from "../tracking/TrackingActivityDialogs";
import type { MediaItem, TrackingChange, TrackingRecord } from "../../types/library";
import type { ItemSummary, SearchResult, StoredMediaType } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, IconButton } from "../../components/ui";
import { LoadingAnnouncement } from "../../components/ui/Skeleton";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ScoreCardsSkeleton, StatusActionSkeleton } from "./DetailSkeleton";
import { LibraryDetailAside } from "./LibraryDetailAside";
import { LibraryRecordsSection } from "./LibraryRecordsSection";
import { MediaArtworkDialog } from "./MediaArtworkDialog";
import { PersonalScoreCard } from "./PersonalScoreCard";
import { AddToListDialog } from "../lists/AddToListDialog";
import { isDetailLoading, type createLibraryDetailModel, type DetailLoading } from "./detailModels";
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
  // The parts that wait for the work's details and records, or on a season page for that season.
  loading?: DetailLoading;
  model: ReturnType<typeof createLibraryDetailModel>;
  onOpenCatalog: (result: SearchResult) => void;
  onRemoved: () => void;
  preferences: UserPreferences;
  recordCreation: Pick<ComponentProps<typeof TrackingEditDialog>, "parentEntryId" | "initialTotal" | "seasonNumber" | "seasonOptions">;
}) {
  const t = useT();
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
      {/* One word for the page: its parts wait as busy regions of their own, without each speaking up. */}
      {isDetailLoading(loading) && <LoadingAnnouncement>{t("detail.loading.detail")}</LoadingAnnouncement>}
      <MediaHero
        actions={
          <>
            {latest ? (
              <StatusControls mediaType={item.media_type} record={latest} onEdit={() => openTrackingEditor(latest)} />
            ) : loading?.records ? <StatusActionSkeleton /> : (
              createWhenEmpty && (
                <ActionButton onClick={() => setCreatingRecord(true)} type="button">
                  <FontAwesomeIcon icon={faPlus} />
                  {t("detail.records.add")}</ActionButton>
              )
            )}
            <IconButton
              className={heroStyles.addToListButton}
              disabled={loading?.actions}
              label={t("detail.catalog.addToList")}
              onClick={() => setAddingToList(true)}
              title={t("detail.catalog.addToList")}
            >
              <FontAwesomeIcon icon={faListUl} />
            </IconButton>
            {artworkEditable && (
              <IconButton
                className={heroStyles.artworkEditButton}
                disabled={loading?.actions}
                label={t("detail.artwork.changeLabel")}
                onClick={() => setArtworkOpen(true)}
                title={t("detail.artwork.change")}
              >
                <FontAwesomeIcon icon={faImages} />
              </IconButton>
            )}
            {(item.source.supports_refresh || loading?.actions) && (
              <IconButton
                className={heroStyles.metadataRefreshButton}
                disabled={loading?.actions}
                label={t("detail.records.refresh")}
                loading={refreshMutation.isPending}
                loadingLabel={t("detail.records.refreshing")}
                onClick={() => refreshMutation.mutate()}
                title={t("detail.records.refresh")}
              >
                <FontAwesomeIcon icon={faRotate} />
              </IconButton>
            )}
          </>
        }
        artworkPointColor={model.pointColor}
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
            loading={!!loading?.records}
            preferences={preferences}
            records={visibleRecords}
            onCreate={() => setCreatingRecord(true)}
            onEdit={openTrackingEditor}
            onOpenActivity={() => onActivityOpenChange(true)}
            onRetry={() => void trackingsQuery.refetch()}
          />

          {hasTimeToBeat && <GameTimeToBeatSection game={item.catalog.game} />}
          {loading?.cast ? <CharacterSectionSkeleton kind={expectedCreditKind(item) ?? "person"} /> : hasCredits(credits) && (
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
          season={creditGroup !== undefined}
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
          onRetry={() => void eventsQuery.refetch()}
          retrying={eventsQuery.isFetching}
        />
      )}</DialogPresence>
      <DialogPresence>{artworkOpen && <MediaArtworkDialog item={item} onClose={() => setArtworkOpen(false)} />}</DialogPresence>
      <DialogPresence>{addingToList && (
        <AddToListDialog
          target={{ kind: "library", work: item }}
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

function StatusControls({ mediaType, onEdit, record }: { mediaType: StoredMediaType; onEdit: () => void; record: TrackingRecord }) {
  const t = useT();
  const label = t("detail.records.editRecent", { label: getRecordSectionLabel(mediaType) });
  return (
    <ActionButton aria-label={label} className={cx(heroStyles.status, statusStyles[record.status])} onClick={onEdit}>
      {getStatusLabel(t, record.status)}
      <FontAwesomeIcon icon={faPenToSquare} />
    </ActionButton>
  );
}
