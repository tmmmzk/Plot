import { FontAwesomeIcon } from "./ui/FontAwesomeIcon";
import { faPlus, faSliders } from "@fortawesome/free-solid-svg-icons";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getLibraryStructures, searchMedia, updatePreferences } from "./api";
import { DialogFrame } from "./DialogFrame";
import {
  type LibrarySort,
  dateTime,
  formatLooseDate,
  getLatestEntriesByMedia,
  getMediaTypeLabel,
  getPosterDate,
  getPosterSummaryText,
  getProgressPercent,
  getStatusIcon,
  getStatusLabel,
  getTrackingNumbers,
  statusOrder
} from "./media";
import { CLIENT_CACHE_TTL_MS, STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "./cache";
import { PosterCardTitle, PosterGrid, PosterShelf, PosterTrackingSummary } from "./PosterCards";
import { AddTrackingDialog } from "./TrackingDialogs";
import type { LibrarySummary, MediaStructure, MediaType, SearchResult, UserPreferences, UserPreferencesPatch } from "./types";
import { ActionButton, Notice, PageHeading, PosterShelfSkeleton, SearchResultsSkeleton } from "./ui";

function LibraryViewControls({
  duplicateDisplay,
  grouping,
  onDuplicateDisplayChange,
  onGroupingChange,
  onSortChange,
  sortBy
}: {
  duplicateDisplay: UserPreferences["duplicate_display"];
  grouping: UserPreferences["library_grouping"];
  onDuplicateDisplayChange: (value: UserPreferences["duplicate_display"]) => void;
  onGroupingChange: (value: UserPreferences["library_grouping"]) => void;
  onSortChange: (value: LibrarySort) => void;
  sortBy: LibrarySort;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <>
      <div className="categoryControls desktopCategoryControls">
        <label><span className="srOnly">목록 구성</span><select aria-label="목록 구성" value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">상태별 보기</option><option value="none">한 번에 보기</option></select></label>
        <label><span className="srOnly">회차 표시</span><select aria-label="회차 표시" value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">최근 기록만</option><option value="all">모든 회차</option></select></label>
        <label><span className="srOnly">정렬</span><select aria-label="정렬" value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">최근 수정순</option><option value="title">제목순</option><option value="release">출시일순</option><option value="progress">진행률순</option></select></label>
      </div>
      <ActionButton className="mobileLibraryViewButton" onClick={() => setMobileOpen(true)} size="compact" type="button">
        <FontAwesomeIcon icon={faSliders} />보기 옵션
      </ActionButton>
      {mobileOpen && (
        <DialogFrame className="libraryFilterDialog" title="라이브러리 보기" onClose={() => setMobileOpen(false)}>
          <div className="libraryFilterFields">
            <label>
              <span>목록 구성</span>
              <select aria-label="목록 구성" value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">상태별 보기</option><option value="none">한 번에 보기</option></select>
            </label>
            <label>
              <span>회차 표시</span>
              <select aria-label="회차 표시" value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">최근 기록만</option><option value="all">모든 회차</option></select>
            </label>
            <label>
              <span>정렬</span>
              <select aria-label="정렬" value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">최근 수정순</option><option value="title">제목순</option><option value="release">출시일순</option><option value="progress">진행률순</option></select>
            </label>
          </div>
          <ActionButton className="primaryButton libraryFilterDone" onClick={() => setMobileOpen(false)} size="large" type="button">완료</ActionButton>
        </DialogFrame>
      )}
    </>
  );
}

export function CategoryScreen({
  library,
  loading,
  mediaType,
  onOpenDetail,
  preferences
}: {
  library: LibrarySummary[];
  loading: boolean;
  mediaType: MediaType;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const [sortBy, setSortBy] = useState<LibrarySort>("recent");
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const allOfType = library.filter((item) => item.media_type === mediaType);
  const uniqueOfType = getLatestEntriesByMedia(allOfType);
  const visible = (duplicateDisplay === "all" ? allOfType : uniqueOfType)
    .sort((a, b) => {
      if (sortBy === "title") return a.title.localeCompare(b.title, preferences.locale);
      if (sortBy === "release") return (b.release_year ?? 0) - (a.release_year ?? 0) || a.title.localeCompare(b.title);
      if (sortBy === "progress") return getProgressPercent(b) - getProgressPercent(a) || dateTime(b.updated_at) - dateTime(a.updated_at);
      return dateTime(b.updated_at) - dateTime(a.updated_at);
    });
  const trackingNumbers = getTrackingNumbers(allOfType);
  const preferenceMutation = useMutation({
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  const grouped = statusOrder
    .map((status) => ({ status, items: visible.filter((item) => item.status === status) }))
    .filter((group) => group.items.length > 0);

  return (
    <section className="pageScreen">
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={duplicateDisplay} grouping={grouping} sortBy={sortBy} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={setSortBy} />}
        subtitle={loading ? "라이브러리를 불러오는 중" : duplicateDisplay === "all" && allOfType.length !== uniqueOfType.length ? `${uniqueOfType.length}개 작품 · ${allOfType.length}개 기록` : `${uniqueOfType.length}개 항목`}
        title={getMediaTypeLabel(mediaType)}
      />
      {loading && <PosterShelfSkeleton count={10} layout="grid" showStatusMetadata />}
      {!loading && !allOfType.length && <Notice>아직 항목이 없습니다</Notice>}
      {!loading && !!visible.length && grouping === "status" && grouped.map((group) => (
        <PosterShelf
          emptyLabel=""
          items={group.items}
          key={group.status}
          layout="grid"
          loading={false}
          preferences={preferences}
          showDateMetadata
          title={getStatusLabel(group.status)}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          onOpenDetail={onOpenDetail}
        />
      ))}
      {!loading && !!visible.length && grouping === "none" && (
        <PosterGrid
          items={visible}
          preferences={preferences}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          onOpenDetail={onOpenDetail}
        />
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </section>
  );
}

export function TVSeriesScreen({
  library,
  loading,
  onOpenSeason,
  preferences
}: {
  library: LibrarySummary[];
  loading: boolean;
  onOpenSeason: (item: LibrarySummary, season: string) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const [sortBy, setSortBy] = useState<LibrarySort>("recent");
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const series = useMemo(
    () => getLatestEntriesByMedia(library.filter((item) => item.media_type === "tv" && item.season_number === null))
      .sort((a, b) => a.title.localeCompare(b.title, preferences.locale)),
    [library, preferences.locale]
  );
  const seriesEntryIds = useMemo(() => series.map((item) => item.id), [series]);
  const structuresQuery = useQuery({
    queryKey: ["media-structures", seriesEntryIds],
    queryFn: ({ signal }) => getLibraryStructures(seriesEntryIds, signal),
    enabled: seriesEntryIds.length > 0,
    staleTime: series.length ? Math.min(...series.map((item) => mediaClientCacheTtl(item))) : 0,
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structureByEntryId = useMemo(() => new Map(
    (structuresQuery.data?.results ?? []).map((result) => [result.entry_id, result])
  ), [structuresQuery.data]);
  const seasonGroupsBySeries = series.map((item) => (
    structureByEntryId.get(item.id)?.structure?.groups ?? []
  ).filter((group) => (group.number ?? 0) > 0));
  const visibleSeriesCount = seasonGroupsBySeries.filter((groups) => groups.length > 0).length;
  const seasonCount = seasonGroupsBySeries.reduce((count, groups) => count + groups.length, 0);
  const loadingStructures = series.length > 0 && structuresQuery.isLoading;
  const structureError = structuresQuery.error?.message
    ?? structuresQuery.data?.results.find((result) => result.error)?.error;
  const preferenceMutation = useMutation({
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  type SeasonCardItem = {
    group: MediaStructure["groups"][number];
    item: LibrarySummary;
    tracking?: LibrarySummary;
  };
  const seasonCards = series.flatMap<SeasonCardItem>((item, index) => {
    const groups = seasonGroupsBySeries[index];
    const result = structureByEntryId.get(item.id);
    if (!result?.structure || result.error || groups.length === 0) return [];
    return groups.flatMap<SeasonCardItem>((group) => {
      const trackings = library
        .filter((entry) => entry.media_id === item.media_id && entry.season_number === group.number)
        .sort((a, b) => b.playthrough - a.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at));
      const visibleTrackings = duplicateDisplay === "all" ? trackings : trackings.slice(0, 1);
      return visibleTrackings.length
        ? visibleTrackings.map<SeasonCardItem>((tracking) => ({ group, item, tracking }))
        : [{ group, item, tracking: undefined }];
    });
  }).sort((a, b) => {
    if (sortBy === "title") {
      return a.item.title.localeCompare(b.item.title, preferences.locale) || (a.group.number ?? 0) - (b.group.number ?? 0);
    }
    if (sortBy === "release") {
      return dateTime(b.group.release_date) - dateTime(a.group.release_date) || a.item.title.localeCompare(b.item.title, preferences.locale);
    }
    if (sortBy === "progress") {
      return getProgressPercent(b.tracking ?? b.item) - getProgressPercent(a.tracking ?? a.item) || dateTime(b.tracking?.updated_at ?? b.group.release_date) - dateTime(a.tracking?.updated_at ?? a.group.release_date);
    }
    return dateTime(b.tracking?.updated_at ?? b.group.release_date) - dateTime(a.tracking?.updated_at ?? a.group.release_date);
  });
  const groupedCards = [
    ...statusOrder.map((status) => ({ key: status, label: getStatusLabel(status), cards: seasonCards.filter((card) => card.tracking?.status === status) })),
    { key: "untracked", label: "기록 없음", cards: seasonCards.filter((card) => !card.tracking) }
  ].filter((group) => group.cards.length > 0);

  return (
    <section className="pageScreen tvSeriesScreen">
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={duplicateDisplay} grouping={grouping} sortBy={sortBy} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={setSortBy} />}
        subtitle={loadingStructures ? "시리즈 정보를 확인하는 중" : `${visibleSeriesCount}개 작품 · ${seasonCount}개 시즌`}
        title="TV 시리즈"
      />
      {(loading || loadingStructures) && <PosterShelfSkeleton count={10} layout="grid" seasonBadge showStatusMetadata />}
      {structureError && <Notice state="error">{structureError}</Notice>}
      {!loading && !loadingStructures && !structureError && !visibleSeriesCount && <Notice>표시할 TV 시리즈가 없습니다</Notice>}
      {!loading && !loadingStructures && !!seasonCards.length && grouping === "status" && groupedCards.map((section) => (
        <section className="posterShelf" key={section.key}>
          <h2>{section.label}</h2>
          <div className="posterGrid">
            {section.cards.map(({ group, item, tracking }) => (
              <TVSeasonCard
                group={group}
                item={item}
                key={`${item.media_id}-${group.id}-${tracking?.id ?? "untracked"}`}
                preferences={preferences}
                showStatusIcon={false}
                tracking={tracking}
                trackingNumber={duplicateDisplay === "all" ? tracking?.playthrough : undefined}
                onOpen={() => onOpenSeason(item, group.id)}
              />
            ))}
          </div>
        </section>
      ))}
      {!loading && !loadingStructures && !!seasonCards.length && grouping === "none" && (
        <div className="posterGrid">
          {seasonCards.map(({ group, item, tracking }) => (
            <TVSeasonCard
              group={group}
              item={item}
              key={`${item.media_id}-${group.id}-${tracking?.id ?? "untracked"}`}
              preferences={preferences}
              showStatusIcon
              tracking={tracking}
              trackingNumber={duplicateDisplay === "all" ? tracking?.playthrough : undefined}
              onOpen={() => onOpenSeason(item, group.id)}
            />
          ))}
        </div>
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </section>
  );
}

function TVSeasonCard({
  group,
  item,
  onOpen,
  preferences,
  showStatusIcon,
  tracking,
  trackingNumber
}: {
  group: MediaStructure["groups"][number];
  item: LibrarySummary;
  onOpen: () => void;
  preferences: UserPreferences;
  showStatusIcon: boolean;
  tracking?: LibrarySummary;
  trackingNumber?: number;
}) {
  const progress = tracking ? getProgressPercent(tracking) : 0;
  const title = `${item.title} · ${group.title}`;
  const summary = tracking ? getPosterSummaryText(tracking, trackingNumber) : "기록 없음";
  const posterDate = tracking ? getPosterDate(tracking, preferences) : group.release_date ? formatLooseDate(group.release_date, preferences) : "";
  return (
    <article className="posterCardSlot">
      <button aria-label={`${title}: ${summary}`} className="posterCard" onClick={onOpen} type="button">
        <span className="posterArtwork">
          {group.poster_url || item.poster_url
            ? <img alt="" loading="lazy" src={group.poster_url || item.poster_url} />
            : <span className="posterPlaceholder">TV</span>}
          {(showStatusIcon && tracking || posterDate) && <span className="posterStatusMetadata">{showStatusIcon && tracking && <span className={`posterStatusIcon status-${tracking.status}`} title={getStatusLabel(tracking.status)}><FontAwesomeIcon icon={getStatusIcon(tracking.status)} /></span>}{posterDate && <time>{posterDate}</time>}</span>}
          {tracking && tracking.status !== "completed" && progress > 0 && <span className="posterProgress" aria-hidden="true"><span style={{ transform: `scaleX(${progress / 100})` }} /></span>}
        </span>
        <PosterCardTitle badge={`시즌 ${group.number}`} title={item.title} />
      </button>
      <div className="posterMetaRow"><span className="posterSummary">{tracking ? <PosterTrackingSummary item={tracking} trackingNumber={trackingNumber} /> : summary}</span></div>
    </article>
  );
}

export function SearchScreen({
  query,
  mediaType,
  library,
  onOpenCatalog,
  preferences,
  onOpenDetail
}: {
  query: string;
  mediaType: MediaType | "";
  library: LibrarySummary[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: UserPreferences;
}) {
  const [addingResult, setAddingResult] = useState<SearchResult | null>(null);
  const searchQuery = useQuery({
    queryKey: ["search", query, mediaType],
    queryFn: ({ signal }) => searchMedia(query, mediaType, signal),
    enabled: !!query,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });

  const results = searchQuery.data?.results ?? [];
  const scopeLabel = mediaType ? getMediaTypeLabel(mediaType) : "전체";

  return (
    <section className="pageScreen searchResultsScreen">
      <PageHeading subtitle={searchQuery.isLoading ? `${scopeLabel} 검색 중` : `${scopeLabel} 검색 · ${results.length}개 결과`} title={query} />
      {searchQuery.isLoading && <SearchResultsSkeleton count={8} />}
      {searchQuery.error && <Notice state="error">{searchQuery.error.message}</Notice>}
      {!!searchQuery.data?.problems.length && (
        <Notice state="warning">{searchQuery.data.problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !results.length && <Notice>검색 결과가 없습니다</Notice>}
      {!!results.length && (
        <div className="searchGrid">
          {results.map((result) => {
            const existing = library.find(
              (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
            );
            const openResult = () => existing ? onOpenDetail(existing.id, existing) : onOpenCatalog(result);
            return (
              <article className="searchCard" key={`${result.provider_key}:${result.provider_id}:${result.media_type}`}>
                <button
                  className="searchPoster"
                  aria-label={`${result.title} 상세 보기`}
                  onClick={openResult}
                  type="button"
                >
                  {result.poster_url ? <img alt="" loading="lazy" src={result.poster_url} /> : <span>{getMediaTypeLabel(result.media_type)}</span>}
                </button>
                <button className="searchResultTitle" onClick={openResult} title={result.title} type="button">{result.title}</button>
                <span title={[result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}>
                  {[result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}
                </span>
                <ActionButton
                  className="searchAction"
                  onClick={() => {
                    if (existing) {
                      onOpenDetail(existing.id, existing);
                      return;
                    }
                    setAddingResult(result);
                  }}
                  size="compact"
                  type="button"
                >
                  {!existing && <FontAwesomeIcon icon={faPlus} />}
                  {existing ? "열기" : "추가"}
                </ActionButton>
              </article>
            );
          })}
        </div>
      )}
      {addingResult && (
        <AddTrackingDialog
          preferences={preferences}
          result={addingResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAddingResult(null)}
        />
      )}
    </section>
  );
}
