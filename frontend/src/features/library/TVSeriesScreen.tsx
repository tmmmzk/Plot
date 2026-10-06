import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { updatePreferences } from "../../api/auth";
import { getItemStructures } from "../../api/library";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { preferencesMutationScope } from "../../lib/preferences";
import { PosterCardTitle, PosterTrackingSummary } from "../../components/poster/PosterCards";
import { Notice, OverflowText, PageHeading, PosterShelfSkeleton } from "../../components/ui";
import { MEDIA_GC_TIME_MS, mediaClientCacheTtl } from "../../lib/cache";
import { dateTime, formatPublicationDate } from "../../lib/format";
import { getLatestEntriesByMedia, getPosterDate, getPosterSummaryText, getProgressPercent } from "../../lib/librarySelectors";
import { type LibrarySort, getStatusIcon, getStatusLabel, statusOrder } from "../../lib/mediaDefinitions";
import type { LibraryRecord, MediaStructure } from "../../types/library";
import type { UserPreferences, UserPreferencesPatch } from "../../types/preferences";
import { queryKeys } from "../../lib/queryKeys";

import { LibraryViewControls } from "./LibraryViewControls";
import { LibraryEmptyState } from "./LibraryEmptyState";

export function TVSeriesScreen({
  library,
  loading,
  onOpenDiscover,
  onOpenSeason,
  preferences
}: {
  library: LibraryRecord[];
  loading: boolean;
  onOpenDiscover: () => void;
  onOpenSeason: (seriesRecord: LibraryRecord, season: string) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const sortBy: LibrarySort = preferences.library_sort ?? "recent";
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const series = useMemo(
    () => getLatestEntriesByMedia(library.filter((row) => row.item.media_type === "tv" && row.scope.season_number === null))
      .sort((a, b) => a.item.title.localeCompare(b.item.title, preferences.locale)),
    [library, preferences.locale]
  );
  const seriesMediaIds = useMemo(() => series.map((row) => row.item.id), [series]);
  const structuresQuery = useQuery({
    queryKey: queryKeys.library.structures(seriesMediaIds),
    queryFn: ({ signal }) => getItemStructures(seriesMediaIds, signal),
    enabled: seriesMediaIds.length > 0,
    staleTime: series.length ? Math.min(...series.map((row) => mediaClientCacheTtl(row.item.release_status))) : 0,
    gcTime: MEDIA_GC_TIME_MS
  });
  const structureByMediaId = useMemo(() => new Map(
    (structuresQuery.data?.results ?? []).map((result) => [result.media_id, result])
  ), [structuresQuery.data]);
  const seasonGroupsBySeries = series.map((row) => (
    structureByMediaId.get(row.item.id)?.structure?.groups ?? []
  ).filter((group) => (group.number ?? 0) > 0));
  const visibleSeriesCount = seasonGroupsBySeries.filter((groups) => groups.length > 0).length;
  const seasonCount = seasonGroupsBySeries.reduce((count, groups) => count + groups.length, 0);
  const loadingStructures = series.length > 0 && structuresQuery.isLoading;
  const structureError = structuresQuery.error?.message
    ?? structuresQuery.data?.results.find((result) => result.error)?.error;
  const preferenceMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated)
  });
  type SeasonCardItem = {
    group: MediaStructure["groups"][number];
    seriesRecord: LibraryRecord;
    tracking?: LibraryRecord;
  };
  const trackingsBySeason = useMemo(() => {
    const groups = new Map<string, LibraryRecord[]>();
    for (const entry of library) {
      if (entry.scope.season_number === null) continue;
      const key = `${entry.item.id}:${entry.scope.season_number}`;
      const entries = groups.get(key);
      if (entries) entries.push(entry);
      else groups.set(key, [entry]);
    }
    for (const entries of groups.values()) {
      entries.sort((a, b) => b.scope.playthrough - a.scope.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at));
    }
    return groups;
  }, [library]);
  const seasonCards = series.flatMap<SeasonCardItem>((seriesRecord, index) => {
    const groups = seasonGroupsBySeries[index];
    const result = structureByMediaId.get(seriesRecord.item.id);
    if (!result?.structure || result.error || groups.length === 0) return [];
    return groups.flatMap<SeasonCardItem>((group) => {
      const trackings = trackingsBySeason.get(`${seriesRecord.item.id}:${group.number}`) ?? [];
      const visibleTrackings = duplicateDisplay === "all" ? trackings : trackings.slice(0, 1);
      return visibleTrackings.length
        ? visibleTrackings.map<SeasonCardItem>((tracking) => ({ group, seriesRecord, tracking }))
        : [{ group, seriesRecord, tracking: undefined }];
    });
  }).sort((a, b) => {
    if (sortBy === "title") {
      return a.seriesRecord.item.title.localeCompare(b.seriesRecord.item.title, preferences.locale) || (a.group.number ?? 0) - (b.group.number ?? 0);
    }
    if (sortBy === "release") {
      return dateTime(b.group.released_at?.value ?? null) - dateTime(a.group.released_at?.value ?? null) || a.seriesRecord.item.title.localeCompare(b.seriesRecord.item.title, preferences.locale);
    }
    if (sortBy === "progress") {
      return getProgressPercent(b.tracking ?? b.seriesRecord) - getProgressPercent(a.tracking ?? a.seriesRecord) || dateTime(b.tracking?.updated_at ?? b.group.released_at?.value ?? null) - dateTime(a.tracking?.updated_at ?? a.group.released_at?.value ?? null);
    }
    return dateTime(b.tracking?.updated_at ?? b.group.released_at?.value ?? null) - dateTime(a.tracking?.updated_at ?? a.group.released_at?.value ?? null);
  });
  const groupedCards = [
    ...statusOrder.map((status) => ({ key: status, label: getStatusLabel(status), cards: seasonCards.filter((card) => card.tracking?.status === status) })),
    { key: "untracked", label: "기록 없음", cards: seasonCards.filter((card) => !card.tracking) }
  ].filter((group) => group.cards.length > 0);

  return (
    <section className="pageScreen tvSeriesScreen">
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={duplicateDisplay} grouping={grouping} sortBy={sortBy} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={(value) => preferenceMutation.mutate({ library_sort: value })} />}
        subtitle={loadingStructures ? "시리즈 정보를 확인하는 중" : `${visibleSeriesCount}개 작품 · ${seasonCount}개 시즌`}
        title="TV 시리즈"
      />
      {(loading || loadingStructures) && <PosterShelfSkeleton count={10} layout="grid" seasonBadge showStatusMetadata />}
      {structureError && <Notice state="error">{structureError}</Notice>}
      {!loading && !loadingStructures && !structureError && !series.length && (
        <LibraryEmptyState
          description="TV 둘러보기에서 시리즈를 찾아 라이브러리에 추가해 보세요."
          onOpenDiscover={onOpenDiscover}
          title="아직 추가한 TV 시리즈가 없어요"
        />
      )}
      {!loading && !loadingStructures && !structureError && !!series.length && !visibleSeriesCount && <Notice>표시할 시즌 정보가 없습니다</Notice>}
      {!loading && !loadingStructures && !!seasonCards.length && grouping === "status" && groupedCards.map((section) => (
        <section className="posterShelf" key={section.key}>
          <h2>{section.label}</h2>
          <div className="posterGrid">
            {section.cards.map(({ group, seriesRecord, tracking }) => (
              <TVSeasonCard
                group={group}
                work={seriesRecord.item}
                key={`${seriesRecord.item.id}-${group.id}-${tracking?.id ?? "untracked"}`}
                preferences={preferences}
                showStatusIcon={false}
                showStatusSummary={false}
                tracking={tracking}
                trackingNumber={duplicateDisplay === "all" ? tracking?.scope.playthrough : undefined}
                onOpen={() => onOpenSeason(seriesRecord, group.id)}
              />
            ))}
          </div>
        </section>
      ))}
      {!loading && !loadingStructures && !!seasonCards.length && grouping === "none" && (
        <div className="posterGrid">
          {seasonCards.map(({ group, seriesRecord, tracking }) => (
            <TVSeasonCard
              group={group}
              work={seriesRecord.item}
              key={`${seriesRecord.item.id}-${group.id}-${tracking?.id ?? "untracked"}`}
              preferences={preferences}
              showStatusIcon
              showStatusSummary
              tracking={tracking}
              trackingNumber={duplicateDisplay === "all" ? tracking?.scope.playthrough : undefined}
              onOpen={() => onOpenSeason(seriesRecord, group.id)}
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
  onOpen,
  preferences,
  showStatusIcon,
  showStatusSummary,
  tracking,
  trackingNumber,
  work
}: {
  group: MediaStructure["groups"][number];
  onOpen: () => void;
  preferences: UserPreferences;
  showStatusIcon: boolean;
  showStatusSummary: boolean;
  tracking?: LibraryRecord;
  trackingNumber?: number;
  work: LibraryRecord["item"];
}) {
  const progress = tracking ? getProgressPercent(tracking) : 0;
  const title = `${work.title} · ${group.title}`;
  const summary = tracking
    ? getPosterSummaryText(tracking, trackingNumber, { includeStatus: showStatusSummary })
    : showStatusSummary ? "기록 없음" : "";
  const posterDate = tracking ? getPosterDate(tracking, preferences) : group.released_at ? formatPublicationDate(group.released_at, preferences) : "";
  return (
    <article className="posterCardSlot">
      <button aria-label={`${title}${summary ? `: ${summary}` : ""}`} className="posterCard" onClick={onOpen} type="button">
        <span className="posterArtwork">
          {group.poster_url || work.images.poster.url
            ? <img alt="" loading="lazy" src={group.poster_url || work.images.poster.url} />
            : <span className="posterPlaceholder">TV</span>}
          {(showStatusIcon && tracking || posterDate) && (
            <span className="posterStatusMetadata">
              {showStatusIcon && tracking && (
                <span className={`posterStatusIcon status-${tracking.status}`} title={getStatusLabel(tracking.status)}>
                  <FontAwesomeIcon className="posterStatusGlyph" icon={getStatusIcon(tracking.status)} />
                </span>
              )}
              {posterDate && <time>{posterDate}</time>}
            </span>
          )}
          {tracking && tracking.status !== "completed" && progress > 0 && <span className="posterProgress" aria-hidden="true"><span style={{ transform: `scaleX(${progress / 100})` }} /></span>}
        </span>
        <PosterCardTitle badge={`시즌 ${group.number}`} title={work.title} />
      </button>
      {summary && <div className="posterMetaRow"><OverflowText className="posterSummary" tooltip={summary}>{tracking ? <PosterTrackingSummary item={tracking} showStatus={showStatusSummary} trackingNumber={trackingNumber} /> : summary}</OverflowText></div>}
    </article>
  );
}
