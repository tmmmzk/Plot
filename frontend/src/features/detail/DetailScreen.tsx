import { seasonOverview } from "./seasonOverview";
import { CharacterSection } from "./CharacterSection";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowLeft, faImages, faListUl, faPenToSquare, faPlus, faRotate } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getLibraryItem, listMediaEvents, listMediaTrackings, refreshLibraryItem } from "../../api";
import { getStatusLabel, isRefreshableProvider, relatedToSearchResult, sortTrackingEntries } from "../../lib/media";
import { hasGameTimeToBeat, GameTimeToBeatSection, HeroScoreSummary, MediaHero, SynopsisDialog } from "./MediaOverview";
import { TrackingEditDialog, type TVSeasonTrackingOption } from "../tracking/TrackingDialogs";
import { ActivityHistoryDialog } from "../tracking/TrackingActivityDialogs";
import { useToast } from "../../components/feedback/Toast";
import type { LibraryItem, RelatedMedia, SearchResult, UserPreferences } from "../../types";
import { ActionButton, DetailSkeleton, IconButton, Notice } from "../../components/ui";
import { LibraryDetailAside } from "./LibraryDetailAside";
import { LibraryRecordsSection } from "./LibraryRecordsSection";
import { LibraryStructureSection } from "./LibraryStructureSection";
import { useLibraryDetailStructure } from "./useLibraryDetailStructure";
import { MediaArtworkDialog } from "./MediaArtworkDialog";
import { AddToListDialog } from "../lists/AddToListDialog";
import { queryKeys } from "../../lib/queryKeys";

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
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [artworkOpen, setArtworkOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LibraryItem | null>(null);
  const [editingFocus, setEditingFocus] = useState<"score" | null>(null);
  const [creatingRecord, setCreatingRecord] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const openRelated = (related: RelatedMedia, provider: string) =>
    onOpenCatalog(relatedToSearchResult(related, provider));
  const itemQuery = useQuery({
    queryKey: queryKeys.library.detail(entryId),
    queryFn: ({ signal }) => getLibraryItem(entryId, signal)
  });
  const openTrackingEditor = (entry: LibraryItem, focus: "score" | null = null) => {
    setEditingFocus(focus);
    setEditingEntry(entry);
  };
  const closeTrackingEditor = () => {
    setEditingEntry(null);
    setEditingFocus(null);
  };
  const trackingsQuery = useQuery({
    queryKey: queryKeys.library.trackings(itemQuery.data?.media_id),
    queryFn: ({ signal }) => listMediaTrackings(itemQuery.data!.media_id, signal),
    enabled: !!itemQuery.data
  });
  const eventsQuery = useQuery({
    queryKey: queryKeys.library.events(itemQuery.data?.media_id),
    queryFn: ({ signal }) => listMediaEvents(itemQuery.data!.media_id, 100, signal),
    enabled: !!itemQuery.data && activityOpen
  });
  const {
    baseQuery: baseStructureQuery,
    groupQuery: seasonStructureQuery,
    requestedQuery: requestedStructure,
    selectedGroup: effectiveGroup,
    structure
  } = useLibraryDetailStructure(entryId, itemQuery.data, initialSeason);
  const refreshMutation = useMutation({
    mutationFn: () => refreshLibraryItem(entryId),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.library.detail(entryId), updated);
      void invalidateTrackingQueries(queryClient, updated.media_id);
      queryClient.invalidateQueries({ queryKey: queryKeys.library.structuresForMedia(updated.media_id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.library.structures() });
      showToast("작품 정보를 새로고침했습니다");
    },
    onError: (error) => showToast(error.message || "작품 정보를 새로 받아오지 못했습니다", "error")
  });

  useEffect(() => {
    setActivityOpen(false);
  }, [entryId, initialSeason]);

  const item = itemQuery.data;
  const requestedSeasonNumber =
    initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item?.media_type === "tv" && requestedSeasonNumber !== null;
  const related = useMemo(() => {
    if (!item) {
      return [];
    }
    const all = trackingsQuery.data ?? [];
    const entries = all.filter(
      (entry) =>
        entry.media_id === item.media_id && entry.season_number === (isSeasonDetail ? requestedSeasonNumber : null)
    );
    if (!isSeasonDetail && !entries.some((entry) => entry.id === item.id)) {
      entries.push(item);
    }
    return sortTrackingEntries(entries);
  }, [isSeasonDetail, item, requestedSeasonNumber, trackingsQuery.data]);
  const tvSeasonTrackingByParent = useMemo(() => {
    const byParent = new Map<number, LibraryItem>();
    if (isSeasonDetail) return byParent;
    for (const entry of trackingsQuery.data ?? []) {
      if (entry.season_number !== null && entry.parent_entry_id !== null) {
        byParent.set(entry.parent_entry_id, entry);
      }
    }
    return byParent;
  }, [isSeasonDetail, trackingsQuery.data]);
  const tvSeasonOptions = useMemo<TVSeasonTrackingOption[]>(() => {
    if (!item || item.media_type !== "tv" || isSeasonDetail || !structure) return [];
    const trackings = trackingsQuery.data ?? [];
    return structure.groups
      .filter((group): group is typeof group & { number: number } => (group.number ?? 0) > 0)
      .sort((a, b) => a.number - b.number)
      .map((group) => ({
        number: group.number,
        title: group.title || `시즌 ${group.number}`,
        total: group.item_count,
        nextPlaythrough:
          Math.max(
            0,
            ...trackings.filter((entry) => entry.season_number === group.number).map((entry) => entry.playthrough)
          ) + 1
      }));
  }, [isSeasonDetail, item, structure, trackingsQuery.data]);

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

  const latest = related[0] ?? null;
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
  const selectedSeason = isSeasonDetail ? structure?.groups.find((group) => group.id === effectiveGroup) : undefined;
  const seasonMetadataLoading = isSeasonDetail && baseStructureQuery.isLoading && !selectedSeason;
  const selectedOverview = isSeasonDetail
    ? seasonOverview(item.title, item.poster_url, item, requestedSeasonNumber, selectedSeason)
    : undefined;
  const seasonMetadata: LibraryItem = selectedOverview
    ? {
        ...item,
        ...selectedOverview.metadata,
        title: selectedOverview.title,
        poster_url: selectedOverview.posterUrl,
        release_year: selectedOverview.year,
        total: selectedOverview.total,
        season_number: requestedSeasonNumber,
        season_title: selectedSeason?.title || `시즌 ${requestedSeasonNumber}`,
        season_poster_url: selectedSeason?.poster_url || ""
      }
    : item;
  const isGame = item.media_type === "game" || item.media_type === "boardgame";
  const visibleRecords = isGame ? (latest ? [latest] : []) : related;
  const hasTimeToBeat = item.media_type === "game" && hasGameTimeToBeat(item);
  const characters = item.characters ?? [];
  const visibleEvents = (eventsQuery.data ?? []).filter((event) =>
    related.some((entry) => entry.id === event.entry_id)
  );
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
            {isRefreshableProvider(item.provider) && (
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
        metadata={seasonMetadata}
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
            seasonTrackingByParent={tvSeasonTrackingByParent}
            onCreate={() => setCreatingRecord(true)}
            onEdit={openTrackingEditor}
            onOpenActivity={() => setActivityOpen(true)}
          />

          {hasTimeToBeat && <GameTimeToBeatSection metadata={item} />}
          {!!characters.length && (
            <CharacterSection
              characters={characters}
              mediaProviderId={item.provider_id}
              mediaType={item.media_type}
              onOpenRelated={openRelated}
              preferences={preferences}
              provider={item.provider}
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
      {synopsisOpen && (
        <SynopsisDialog
          description={seasonMetadata.description}
          title={seasonMetadata.title}
          onClose={() => setSynopsisOpen(false)}
        />
      )}
      {activityOpen && (
        <ActivityHistoryDialog
          error={eventsQuery.error?.message}
          events={visibleEvents}
          item={seasonMetadata}
          loading={eventsQuery.isLoading}
          preferences={preferences}
          onClose={() => setActivityOpen(false)}
        />
      )}
      {artworkOpen && <MediaArtworkDialog item={item} onClose={() => setArtworkOpen(false)} />}
      {addingToList && (
        <AddToListDialog
          target={{ kind: "library", mediaId: item.media_id }}
          onClose={() => setAddingToList(false)}
        />
      )}
      {editingEntry && (
        <TrackingEditDialog
          entry={editingEntry}
          initialFocus={editingFocus}
          preferences={preferences}
          onClose={closeTrackingEditor}
          onDeleted={handleDeleted}
        />
      )}
      {creatingRecord && (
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
      )}
    </section>
  );
}

function StatusControls({ entry, onEdit }: { entry: LibraryItem; onEdit: () => void }) {
  const label =
    entry.media_type === "game" || entry.media_type === "boardgame"
      ? "최근 플레이 기록 수정"
      : entry.media_type === "book"
        ? "최근 독서 기록 수정"
        : "최근 시청 기록 수정";
  return (
    <button aria-label={label} className={`heroStatus status-${entry.status}`} onClick={onEdit} type="button">
      {getStatusLabel(entry.status)}
      <FontAwesomeIcon icon={faPenToSquare} />
    </button>
  );
}
