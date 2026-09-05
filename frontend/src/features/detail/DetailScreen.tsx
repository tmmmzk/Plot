import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import {
  faArrowLeft,
  faCheck,
  faArrowUpRightFromSquare,
  faCalendarDays,
  faHourglassHalf,
  faPenToSquare,
  faPlus,
  faRotate,
  faStar
} from "@fortawesome/free-solid-svg-icons";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createEpisodeWatch,
  getLibraryItem,
  getLibraryStructure,
  listEpisodeWatches,
  listMediaEvents,
  listMediaTrackings,
  refreshLibraryItem
} from "../../api";
import {
  dateTime,
  formatDate,
  formatDateRange,
  formatHourValue,
  formatLooseDate,
  getDetailRows,
  getRecordProgressText,
  getRecordSectionLabel,
  getSeasonTrackingSummary,
  getStatusLabel,
  isRefreshableProvider,
  providerNames,
  relatedToSearchResult,
  sortTrackingEntries
} from "../../lib/media";
import { STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "../../lib/cache";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import {
  hasGameTimeToBeat,
  CharacterSection,
  GameTimeToBeatSection,
  HeroScoreSummary,
  MediaHero,
  RelatedMediaRail,
  SynopsisDialog
} from "./MediaOverview";
import { TrackingEditDialog, type TVSeasonTrackingOption } from "../tracking/TrackingDialogs";
import {
  ActivityHistoryDialog,
  EpisodeWatchDialog,
  episodeWatchTimestamp,
  formatEpisodeWatchTime
} from "../tracking/TrackingActivityDialogs";
import { useToast } from "../../components/feedback/Toast";
import type {
  EpisodeWatch,
  LibraryItem,
  MediaStructure,
  NextRelease,
  RelatedMedia,
  SearchResult,
  StructureItem,
  UserPreferences
} from "../../types";
import { ActionButton, DetailSkeleton, FactsSkeleton, IconButton, LoadingSpinner, Notice, StructureSkeleton } from "../../components/ui";

function RecordCardHeading({ entry, attachedSeason }: { entry: LibraryItem; attachedSeason?: LibraryItem }) {
  const status = getStatusLabel(entry.status);
  if (attachedSeason?.season_number !== null && attachedSeason?.season_number !== undefined) {
    return (
      <header className="recordCardSeasonHeading">
        <span className="posterSeasonBadge">시즌 {attachedSeason.season_number}</span>
        <strong>{status} · {attachedSeason.playthrough}회차</strong>
      </header>
    );
  }
  return <header><strong>{status}{entry.playthrough > 1 ? ` · ${entry.playthrough}회차` : ""}</strong></header>;
}

function formatNextReleaseTime(nextRelease: NextRelease, preferences: UserPreferences) {
  const date = new Date(nextRelease.airs_at);
  if (Number.isNaN(date.getTime())) return nextRelease.airs_at;
  const dateText = formatDate(nextRelease.airs_at, preferences);
  if (nextRelease.precision === "date") return dateText;
  const timeText = new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
  return `${dateText} ${timeText}`;
}

function NextReleaseSection({ nextRelease, preferences }: { nextRelease: NextRelease; preferences: UserPreferences }) {
  const episode = nextRelease.season_number === null
    ? `에피소드 ${nextRelease.episode_number}`
    : `시즌 ${nextRelease.season_number} · 에피소드 ${nextRelease.episode_number}`;
  return (
    <section aria-label="방영 중" className="factsSection detailSection nextReleaseSection">
      <div className="detailSectionHeading">
        <h2>방영 중</h2>
      </div>
      <div className="nextReleaseContent">
        <strong>{episode}</strong>
        <time dateTime={nextRelease.airs_at}>{formatNextReleaseTime(nextRelease, preferences)}</time>
      </div>
    </section>
  );
}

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
  const [editingEntry, setEditingEntry] = useState<LibraryItem | null>(null);
  const [editingFocus, setEditingFocus] = useState<"score" | null>(null);
  const [creatingRecord, setCreatingRecord] = useState(false);
  const itemQuery = useQuery({ queryKey: ["library", entryId], queryFn: ({ signal }) => getLibraryItem(entryId, signal) });
  const [deletedEntryIds, setDeletedEntryIds] = useState<Set<number>>(() => new Set());
  const openTrackingEditor = (entry: LibraryItem, focus: "score" | null = null) => {
    setEditingFocus(focus);
    setEditingEntry(entry);
  };
  const closeTrackingEditor = () => {
    setEditingEntry(null);
    setEditingFocus(null);
  };
  const trackingsQuery = useQuery({
    queryKey: ["media-trackings", itemQuery.data?.media_id],
    queryFn: ({ signal }) => listMediaTrackings(itemQuery.data!.media_id, signal),
    enabled: !!itemQuery.data
  });
  const eventsQuery = useQuery({
    queryKey: ["media-events", itemQuery.data?.media_id],
    queryFn: ({ signal }) => listMediaEvents(itemQuery.data!.media_id, 100, signal),
    enabled: !!itemQuery.data && activityOpen
  });
  const baseStructureQuery = useQuery({
    queryKey: ["media-structure", itemQuery.data?.media_id, "base"],
    queryFn: ({ signal }) => getLibraryStructure(entryId, "", signal),
    enabled: !!itemQuery.data,
    staleTime: mediaClientCacheTtl(itemQuery.data),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const effectiveGroup = initialSeason ?? baseStructureQuery.data?.selected_group ?? "";
  const seasonStructureQuery = useQuery({
    queryKey: ["media-structure", itemQuery.data?.media_id, "group", effectiveGroup],
    queryFn: ({ signal }) => getLibraryStructure(entryId, effectiveGroup, signal),
    enabled: !!itemQuery.data && !!effectiveGroup && effectiveGroup !== baseStructureQuery.data?.selected_group,
    staleTime: mediaClientCacheTtl(itemQuery.data),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structure = useMemo(() => {
    const base = baseStructureQuery.data;
    const selected = effectiveGroup === base?.selected_group ? undefined : seasonStructureQuery.data;
    if (!base) return selected;
    if (!selected) return base;
    return {
      ...base,
      ...selected,
      groups: base.groups.map((group) => selected.groups.find((item) => item.id === group.id) ?? group),
      related: base.related.length ? base.related : selected.related
    };
  }, [baseStructureQuery.data, effectiveGroup, seasonStructureQuery.data]);
  const refreshMutation = useMutation({
    mutationFn: () => refreshLibraryItem(entryId),
    onSuccess: (updated) => {
      queryClient.setQueryData(["library", entryId], updated);
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["media-trackings", updated.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-events", updated.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-structure", updated.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-structures"] });
      showToast("작품 정보를 새로고침했습니다");
    },
    onError: (error) => showToast(error.message || "작품 정보를 새로 받아오지 못했습니다", "error")
  });

  useEffect(() => {
    setDeletedEntryIds(new Set());
    setActivityOpen(false);
  }, [entryId, initialSeason]);

  const item = itemQuery.data;
  const requestedSeasonNumber = initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item?.media_type === "tv" && requestedSeasonNumber !== null;
  const related = useMemo(() => {
    if (!item) {
      return [];
    }
    const all = trackingsQuery.data ?? [];
    const entries = all.filter((entry) =>
      entry.media_id === item.media_id
      && entry.season_number === (isSeasonDetail ? requestedSeasonNumber : null)
      && !deletedEntryIds.has(entry.id)
    );
    if (!isSeasonDetail && !deletedEntryIds.has(item.id) && !entries.some((entry) => entry.id === item.id)) {
      entries.push(item);
    }
    return sortTrackingEntries(entries);
  }, [deletedEntryIds, isSeasonDetail, item, requestedSeasonNumber, trackingsQuery.data]);
  const tvSeasonTrackingByParent = useMemo(() => {
    const byParent = new Map<number, LibraryItem>();
    if (isSeasonDetail) return byParent;
    for (const entry of trackingsQuery.data ?? []) {
      if (
        entry.season_number !== null
        && entry.parent_entry_id !== null
        && !deletedEntryIds.has(entry.id)
      ) {
        byParent.set(entry.parent_entry_id, entry);
      }
    }
    return byParent;
  }, [deletedEntryIds, isSeasonDetail, trackingsQuery.data]);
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
        nextPlaythrough: Math.max(
          0,
          ...trackings
            .filter((entry) => entry.season_number === group.number)
            .map((entry) => entry.playthrough)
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
  const requestedStructure = baseStructureQuery.data?.selected_group === effectiveGroup
    ? baseStructureQuery
    : seasonStructureQuery;
  if (isSeasonDetail && !requestedStructure.data) {
    if (requestedStructure.isError) {
      return (
        <section className="pageScreen">
          <Notice state="error">{requestedStructure.error.message || "시즌 정보를 불러오지 못했습니다"}</Notice>
          <ActionButton onClick={() => onSeasonChanged()} type="button"><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>
          <ActionButton onClick={() => requestedStructure.refetch()} type="button">다시 시도</ActionButton>
        </section>
      );
    }
    return <DetailSkeleton />;
  }
  if (isSeasonDetail && trackingsQuery.isLoading) return <DetailSkeleton />;
  if (isSeasonDetail && requestedStructure.data?.selected_group !== effectiveGroup) {
    return <section className="pageScreen"><Notice state="error">해당 시즌 정보를 찾지 못했습니다.</Notice><ActionButton onClick={() => onSeasonChanged()}><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton></section>;
  }
  const selectedSeason = isSeasonDetail
    ? structure?.groups.find((group) => group.id === effectiveGroup)
    : undefined;
  const seasonMetadataLoading = isSeasonDetail && baseStructureQuery.isLoading && !selectedSeason;
  const seasonMetadata: LibraryItem = isSeasonDetail ? {
    ...item,
    title: `${item.title} · ${selectedSeason?.title || `시즌 ${requestedSeasonNumber}`}`,
    poster_url: selectedSeason?.poster_url || item.poster_url,
    release_date: selectedSeason?.release_date || "",
    release_year: selectedSeason?.release_date ? Number(selectedSeason.release_date.slice(0, 4)) || null : null,
    episode_count: selectedSeason?.item_count ?? null,
    total: selectedSeason?.item_count ?? null,
    description: selectedSeason?.description || "",
    end_date: selectedSeason?.end_date || "",
    media_status: selectedSeason?.media_status || "",
    average_score: selectedSeason?.average_score ?? null,
    duration_minutes: selectedSeason?.duration_minutes ?? null,
    media_format: "",
    source: "",
    studios: [],
    creators: [],
    language: "",
    season_number: requestedSeasonNumber,
    season_title: selectedSeason?.title || `시즌 ${requestedSeasonNumber}`,
    season_poster_url: selectedSeason?.poster_url || ""
  } : item;
  const isGame = item.media_type === "game" || item.media_type === "boardgame";
  const visibleRecords = isGame ? (latest ? [latest] : []) : related;
  const detailRows = getDetailRows(seasonMetadata, { includeAverageScore: false });
  const hasTimeToBeat = item.media_type === "game" && hasGameTimeToBeat(item);
  const characters = item.characters ?? [];
  const visibleEvents = (eventsQuery.data ?? []).filter((event) => related.some((entry) => entry.id === event.entry_id));
  const handleDeleted = (deletedEntryId: number) => {
    const remaining = related.filter((entry) => entry.id !== deletedEntryId);
    setDeletedEntryIds((current) => new Set(current).add(deletedEntryId));
    if (deletedEntryId === entryId && remaining.length) {
      onEntryChanged(remaining[0]);
    } else if (deletedEntryId === entryId) {
      queryClient.removeQueries({ exact: true, queryKey: ["library", entryId] });
      onEntryChanged(null);
    }
  };
  return (
    <section className="detailScreen">
      <MediaHero
        actions={(
          <>
            {isSeasonDetail && <ActionButton onClick={() => onSeasonChanged()} size="large"><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>}
            {latest
              ? <StatusControls entry={latest} onEdit={() => openTrackingEditor(latest)} />
              : isSeasonDetail && <ActionButton onClick={() => setCreatingRecord(true)} type="button"><FontAwesomeIcon icon={faPlus} />기록 추가</ActionButton>}
            {isRefreshableProvider(item.provider) && (
              <IconButton className="metadataRefreshButton" label="작품 정보 새로 고침" loading={refreshMutation.isPending} loadingLabel="작품 정보 새로 고침 중" onClick={() => refreshMutation.mutate()} title="작품 정보 새로 고침">
                <FontAwesomeIcon icon={faRotate} />
              </IconButton>
            )}
          </>
        )}
        metadata={seasonMetadata}
        originalTitle={item.original_title}
        posterUrl={seasonMetadata.poster_url}
        scoreSummary={<HeroScoreSummary item={seasonMetadata} personalScore={latest?.score ?? null} onPersonalScoreClick={latest ? () => openTrackingEditor(latest, "score") : undefined} />}
        title={seasonMetadata.title}
        onReadMore={() => setSynopsisOpen(true)}
      />
      <div className={`detailBody libraryDetailBody${isGame ? " isGameDetail" : ""}${hasTimeToBeat ? " hasTimeToBeat" : ""}`} data-testid="detail-layout">
        <div className={`detailPrimary${hasTimeToBeat ? " hasTimeToBeat" : ""}`}>
          <section className="recordsSection detailSection">
            <DragScrollRail
              actions={(
                <div className="detailHeadingActions">
                  <button className="activityHistoryButton" onClick={() => setActivityOpen(true)} type="button">활동 히스토리</button>
                  {!isGame && <IconButton disabled={item.media_type === "tv" && !isSeasonDetail && !tvSeasonOptions.length} label="기록 추가" onClick={() => setCreatingRecord(true)}><FontAwesomeIcon icon={faPlus} /></IconButton>}
                </div>
              )}
              className="recordRail"
              heading={<h2>{getRecordSectionLabel(item.media_type)}</h2>}
              headingClassName="detailSectionHeading"
              itemCount={visibleRecords.length}
              label={getRecordSectionLabel(item.media_type)}
            >
              {visibleRecords.map((entry) => isGame ? (
                <article className="recordCard gameRecordCard" key={entry.id}>
                  <button aria-label="플레이 기록 수정" className="recordCardEditTarget" onClick={() => openTrackingEditor(entry)} type="button" />
                  <header>
                    <span className="recordStatusBadge" data-status={entry.status}>{getStatusLabel(entry.status)}</span>
                  </header>
                  <div className="gameRecordMetric">
                    <p className="gamePlaytimeValue"><strong>{formatHourValue(entry.progress)}</strong><small>시간</small></p>
                  </div>
                  <div className="gameRecordFoot">
                    <span><FontAwesomeIcon icon={faCalendarDays} />{formatDateRange(entry.started_on, entry.finished_on, preferences, entry.started_on_unknown, entry.finished_on_unknown)}</span>
                  </div>
                </article>
              ) : (
                <article className="recordCard" key={entry.id}>
                  <button aria-label="시청 기록 수정" className="recordCardEditTarget" onClick={() => openTrackingEditor(entry)} type="button" />
                  <RecordCardHeading entry={entry} attachedSeason={tvSeasonTrackingByParent.get(entry.id)} />
                  <span><FontAwesomeIcon icon={faCalendarDays} />{formatDateRange(entry.started_on, entry.finished_on, preferences, entry.started_on_unknown, entry.finished_on_unknown)}</span>
                  {entry.status === "completed" ? (
                    <span><FontAwesomeIcon icon={faStar} />{entry.score !== null ? entry.score : "점수 없음"}</span>
                  ) : (
                    <span><FontAwesomeIcon icon={faHourglassHalf} />{getRecordProgressText(entry)}</span>
                  )}
                </article>
              ))}
            </DragScrollRail>
            {trackingsQuery.error && <Notice state="error">{trackingsQuery.error.message}</Notice>}
            {!visibleRecords.length && <div className="emptyRecordsNotice"><Notice>아직 기록이 없습니다</Notice></div>}
          </section>

          {hasTimeToBeat && <GameTimeToBeatSection metadata={item} />}
          {!!characters.length && <CharacterSection characters={characters} />}
        </div>

        <div className="detailAside">
          {item.next_release && <NextReleaseSection nextRelease={item.next_release} preferences={preferences} />}
          <section className="factsSection detailSection">
            <h2>작품 정보</h2>
            {seasonMetadataLoading ? <FactsSkeleton rows={7} /> : (
              <dl className="factList">
                {detailRows.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
                <div>
                  <dt>공급자</dt>
                  <dd>{item.external_url ? <a href={item.external_url} rel="noreferrer" target="_blank">{providerNames[item.provider] ?? item.provider}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a> : providerNames[item.provider] ?? item.provider}</dd>
                </div>
              </dl>
            )}
          </section>
        </div>

      </div>
      <DetailStructureSection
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
        onOpenRelated={(related, provider) => onOpenCatalog(relatedToSearchResult(related, provider))}
        onOpenSeason={onSeasonChanged}
      />
      {synopsisOpen && <SynopsisDialog description={seasonMetadata.description} title={seasonMetadata.title} onClose={() => setSynopsisOpen(false)} />}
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
      {editingEntry && <TrackingEditDialog entry={editingEntry} initialFocus={editingFocus} preferences={preferences} onClose={closeTrackingEditor} onDeleted={handleDeleted} />}
      {creatingRecord && <TrackingEditDialog createNew entry={latest ?? seasonMetadata} parentEntryId={isSeasonDetail ? item.id : undefined} preferences={preferences} seasonOptions={tvSeasonOptions} onClose={() => setCreatingRecord(false)} onDeleted={handleDeleted} onSaved={isSeasonDetail || item.media_type === "tv" ? undefined : onEntryChanged} />}
    </section>
  );
}

function DetailStructureSection({
  error,
  fetching,
  item,
  loading,
  onOpenRelated,
  onOpenSeason,
  preferences,
  seasonDetail,
  seasonNumber,
  seasonTrackings,
  selectedGroup,
  structure
}: {
  error?: string;
  fetching: boolean;
  item: LibraryItem;
  loading: boolean;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  onOpenSeason: (season: string) => void;
  preferences: UserPreferences;
  seasonDetail: boolean;
  seasonNumber: number | null;
  seasonTrackings: LibraryItem[];
  selectedGroup: string;
  structure?: MediaStructure;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [visibleCount, setVisibleCount] = useState(24);
  const [selectedEpisode, setSelectedEpisode] = useState<StructureItem | null>(null);
  const canTrackEpisodes = seasonDetail && seasonNumber !== null && seasonNumber > 0
    && structure?.kind === "episodes" && structure.selected_group === selectedGroup;
  const episodeWatchesQuery = useQuery({
    queryKey: ["episode-watches", item.media_id, seasonNumber],
    queryFn: ({ signal }) => listEpisodeWatches(item.id, seasonNumber!, signal),
    enabled: canTrackEpisodes
  });
  const quickWatchMutation = useMutation({
    mutationFn: ({ episode, season }: { episode: StructureItem; season: number }) => createEpisodeWatch(item.id, season, episode.number!, episode.id, new Date().toISOString()),
    onSuccess: (watch, { season }) => {
      queryClient.setQueryData<EpisodeWatch[]>(["episode-watches", item.media_id, season], (current) => [watch, ...(current ?? []).filter((entry) => entry.id !== watch.id)]);
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["media-trackings", item.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-events", item.media_id] });
      showToast("에피소드 시청 기록을 추가했습니다");
    },
    onError: (error) => showToast(error.message || "시청 기록을 추가하지 못했습니다", "error")
  });
  useEffect(() => setVisibleCount(24), [selectedGroup, structure?.items.length]);
  useEffect(() => setSelectedEpisode(null), [seasonNumber]);

  if (loading && !structure) {
    return <StructureSkeleton mediaType={item.media_type} rows={4} seasonDetail={seasonDetail} />;
  }
  if (error && !structure) {
    return <section className="detailStructureSection"><Notice state="error">{error}</Notice></section>;
  }
  if (!structure || (!structure.groups.length && !structure.items.length && !structure.related.length)) {
    return null;
  }

  if (item.media_type === "tv" && structure.groups.length > 0 && !seasonDetail) {
    const seasons = structure.groups;
    return (
      <section className="detailStructureSection structure-seasons">
        {!!seasons.length && (
          <div className="structureBlock">
            <DragScrollRail className="relatedMediaRail" heading={<h2>시즌</h2>} headingClassName="structureHeading" itemCount={seasons.length} label="시즌">
              {seasons.map((group) => {
                const tracking = seasonTrackings
                  .filter((entry) => entry.season_number === group.number)
                  .sort((a, b) => b.playthrough - a.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at))[0];
                return (
                  <button className="relatedMediaCard" key={group.id} onClick={() => onOpenSeason(group.id)} type="button">
                    <span>{group.poster_url || item.poster_url ? <img alt="" loading="lazy" src={group.poster_url || item.poster_url} /> : <span className="posterPlaceholder">TV</span>}</span>
                    <strong>{group.title}</strong>
                    <em>{tracking ? getSeasonTrackingSummary(tracking) : group.item_count !== null ? `${group.item_count}개 에피소드` : "기록 없음"}</em>
                  </button>
                );
              })}
            </DragScrollRail>
          </div>
        )}
        {error && <Notice state="error">{error}</Notice>}
        {!!structure.related.length && (
          <RelatedMediaRail preferences={preferences} related={structure.related} provider={structure.provider} onOpenRelated={onOpenRelated} />
        )}
      </section>
    );
  }

  const itemLabel = structure.kind === "episodes" ? "에피소드" : structure.kind === "editions" ? "판본" : "작품 구성";
  const visibleItems = structure.items.slice(0, visibleCount);
  return (
    <>
    <section className={`detailStructureSection structure-${structure.kind}`}>
      {(!!structure.groups.length || !!structure.items.length) && (
        <div className="structureBlock">
          <div className="structureHeading">
            <h2>{itemLabel}{fetching && <LoadingSpinner className="structureLoadingIcon" label="작품 구성 갱신 중" />}</h2>
          </div>
          {canTrackEpisodes && episodeWatchesQuery.error && <Notice state="error">{episodeWatchesQuery.error.message}<ActionButton onClick={() => episodeWatchesQuery.refetch()}>다시 시도</ActionButton></Notice>}
          {!!visibleItems.length && <div className="structureItemList">
            {visibleItems.map((structureItem) => {
              const watches = structureItem.number === null
                ? []
                : (episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === structureItem.number);
              const lastWatch = watches[0];
              return (
                <article className="structureItem" key={structureItem.id}>
                  {structureItem.image_url && <img alt="" loading="lazy" src={structureItem.image_url} />}
                  <span className="structureNumber">{structureItem.number ?? "-"}</span>
                  <div>
                    <strong>{structureItem.title}</strong>
                    <span>{[structureItem.subtitle, structureItem.release_date ? formatLooseDate(structureItem.release_date, preferences) : "", structureItem.duration_minutes ? `${structureItem.duration_minutes}분` : ""].filter(Boolean).join(" · ")}</span>
                    {structureItem.description && <p>{structureItem.description}</p>}
                    {lastWatch && (
                      <button className="episodeWatchSummary" onClick={() => setSelectedEpisode(structureItem)} type="button">
                        최근 {formatEpisodeWatchTime(lastWatch, preferences)}{watches.length > 1 ? ` · ${watches.length}회 시청` : " · 시청 완료"}
                      </button>
                    )}
                  </div>
                  <div className="structureItemActions">
                    {canTrackEpisodes && structureItem.number !== null && structureItem.number > 0 && (
                      <>
                        <IconButton
                          className={`structureIconButton${watches.length ? " isTracked" : ""}`}
                          disabled={episodeWatchesQuery.isPending || episodeWatchesQuery.isError || quickWatchMutation.isPending}
                          loading={quickWatchMutation.isPending && quickWatchMutation.variables.episode.id === structureItem.id}
                          loadingLabel="시청 기록 저장 중"
                          label={`${structureItem.title} ${watches.length ? "시청 기록 보기" : "지금 시청 완료"}`}
                          onClick={() => watches.length ? setSelectedEpisode(structureItem) : quickWatchMutation.mutate({ episode: structureItem, season: seasonNumber! })}
                          title={watches.length ? "시청 기록 보기" : "지금 시청 완료"}
                        >
                          <FontAwesomeIcon icon={faCheck} />
                        </IconButton>
                        {!watches.length && <IconButton className="structureIconButton" disabled={episodeWatchesQuery.isPending || episodeWatchesQuery.isError || quickWatchMutation.isPending} label={`${structureItem.title} 시청 날짜 지정`} onClick={() => setSelectedEpisode(structureItem)} title="시청 날짜 지정"><FontAwesomeIcon icon={faCalendarDays} /></IconButton>}
                      </>
                    )}
                    {structureItem.external_url && <a aria-label={`${structureItem.title} 원본 열기`} className="structureIconButton" href={structureItem.external_url} rel="noreferrer" target="_blank" title="원본 열기"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
                  </div>
                </article>
              );
            })}
          </div>}
          {!visibleItems.length && <p className="structureEmpty">아직 공개된 항목이 없습니다</p>}
          {visibleCount < structure.items.length && <ActionButton className="structureMoreButton" onClick={() => setVisibleCount((count) => count + 24)} type="button">더 보기</ActionButton>}
        </div>
      )}
      {error && <Notice state="error">{error}</Notice>}
      {!!structure.related.length && (
        <RelatedMediaRail preferences={preferences} related={structure.related} provider={structure.provider} onOpenRelated={onOpenRelated} />
      )}
    </section>
    {selectedEpisode && seasonNumber !== null && (
      <EpisodeWatchDialog
        entryId={item.id}
        episode={selectedEpisode}
        error={episodeWatchesQuery.error?.message}
        loading={episodeWatchesQuery.isLoading}
        mediaId={item.media_id}
        preferences={preferences}
        seasonNumber={seasonNumber}
        watches={(episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === selectedEpisode.number)}
        onClose={() => setSelectedEpisode(null)}
        onDeleted={(watchId) => {
          queryClient.setQueryData<EpisodeWatch[]>(["episode-watches", item.media_id, seasonNumber], (current) => current?.filter((watch) => watch.id !== watchId));
          showToast("에피소드 시청 기록을 삭제했습니다");
        }}
        onSaved={(watch) => {
          queryClient.setQueryData<EpisodeWatch[]>(["episode-watches", item.media_id, seasonNumber], (current) => {
            const next = [watch, ...(current ?? []).filter((item) => item.id !== watch.id)];
            return next.sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);
          });
          showToast("에피소드 시청 기록을 추가했습니다");
        }}
      />
    )}
    </>
  );
}

function StatusControls({ entry, onEdit }: { entry: LibraryItem; onEdit: () => void }) {
  const label = entry.media_type === "game" || entry.media_type === "boardgame"
    ? "최근 플레이 기록 수정"
    : entry.media_type === "book"
      ? "최근 독서 기록 수정"
      : "최근 시청 기록 수정";
  return (
    <button aria-label={label} className={`heroStatus status-${entry.status}`} onClick={onEdit} type="button">
      {getStatusLabel(entry.status)}<FontAwesomeIcon icon={faPenToSquare} />
    </button>
  );
}
