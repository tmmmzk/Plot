import { faCalendarDays, faCheck } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { createEpisodeWatch, listEpisodeWatches } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, IconButton, LoadingSpinner, Notice, OverflowText, StructureSkeleton } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import { getSeasonTrackingSummary, sortRecords } from "../../lib/librarySelectors";
import { queryKeys } from "../../lib/queryKeys";
import type { EpisodeWatch, MediaItem, MediaStructure, StructureItem, TrackingRecord } from "../../types/library";
import type { LinkedMedia } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { EpisodeWatchDialog, episodeWatchTimestamp, formatEpisodeWatchTime } from "../tracking/TrackingActivityDialogs";
import { RelatedMediaRail } from "./MediaOverview";
import { SeasonRail, StructureItemRow } from "./StructureContent";

export function LibraryStructureSection({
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
  seriesRecordId,
  structure
}: {
  error?: string;
  fetching: boolean;
  item: MediaItem;
  loading: boolean;
  onOpenRelated: (related: LinkedMedia, provider: string) => void;
  onOpenSeason: (season: string) => void;
  preferences: UserPreferences;
  seasonDetail: boolean;
  seasonNumber: number | null;
  seasonTrackings: TrackingRecord[];
  selectedGroup: string;
  // Episode watches belong to the series record the season records sit under.
  seriesRecordId: number | null;
  structure?: MediaStructure;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [visibleCount, setVisibleCount] = useState(24);
  const [selectedEpisode, setSelectedEpisode] = useState<StructureItem | null>(null);
  const canTrackEpisodes =
    seasonDetail &&
    seasonNumber !== null &&
    seasonNumber > 0 &&
    seriesRecordId !== null &&
    structure?.kind === "episodes" &&
    structure.selected_group === selectedGroup;
  const episodeWatchesQuery = useQuery({
    queryKey: queryKeys.library.episodeWatches(item.id, seasonNumber ?? undefined),
    queryFn: ({ signal }) => listEpisodeWatches(item.id, seasonNumber!, signal),
    enabled: canTrackEpisodes
  });
  const quickWatchMutation = useMutation({
    mutationFn: ({ episode, season }: { episode: StructureItem; season: number }) =>
      createEpisodeWatch(seriesRecordId!, season, episode.number!, episode.id, new Date().toISOString()),
    onSuccess: (watch, { season }) => {
      queryClient.setQueryData<EpisodeWatch[]>(queryKeys.library.episodeWatches(item.id, season), (current) => [
        watch,
        ...(current ?? []).filter((entry) => entry.id !== watch.id)
      ]);
      void invalidateTrackingQueries(queryClient, item.id);
      showToast("에피소드 시청 기록을 추가했습니다");
    },
    onError: (error) => showToast(error.message || "시청 기록을 추가하지 못했습니다", "error")
  });

  useEffect(() => setVisibleCount(24), [selectedGroup, structure?.items.length]);
  useEffect(() => setSelectedEpisode(null), [seasonNumber]);

  if (loading && !structure)
    return <StructureSkeleton mediaType={item.media_type} rows={4} seasonDetail={seasonDetail} />;
  if (error && !structure)
    return (
      <section className="detailStructureSection">
        <Notice state="error">{error}</Notice>
      </section>
    );
  if (!structure || (!structure.groups.length && !structure.items.length && !structure.related.length)) return null;

  if (item.media_type === "tv" && structure.groups.length > 0 && !seasonDetail) {
    return (
      <section className="detailStructureSection structure-seasons">
        <SeasonRail
          groups={structure.groups}
          posterUrl={item.images.poster.url}
          preferences={preferences}
          onOpen={onOpenSeason}
          summary={(group) => {
            const tracking = sortRecords(
              seasonTrackings.filter((record) => record.scope.season_number === group.number)
            )[0];
            return tracking ? getSeasonTrackingSummary(tracking) : undefined;
          }}
        />
        {error && <Notice state="error">{error}</Notice>}
        {!!structure.related.length && (
          <RelatedMediaRail
            preferences={preferences}
            related={structure.related}
            provider={structure.provider}
            onOpenRelated={onOpenRelated}
          />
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
              <h2>
                {itemLabel}
                {fetching && <LoadingSpinner className="structureLoadingIcon" label="작품 구성 갱신 중" />}
              </h2>
            </div>
            {canTrackEpisodes && episodeWatchesQuery.error && (
              <Notice state="error">
                {episodeWatchesQuery.error.message}
                <ActionButton onClick={() => episodeWatchesQuery.refetch()}>다시 시도</ActionButton>
              </Notice>
            )}
            {!!visibleItems.length && (
              <div className="structureItemList">
                {visibleItems.map((structureItem) => {
                  const watches =
                    structureItem.number === null
                      ? []
                      : (episodeWatchesQuery.data ?? []).filter(
                          (watch) => watch.episode_number === structureItem.number
                        );
                  const lastWatch = watches[0];
                  return (
                    <StructureItemRow
                      actions={
                        canTrackEpisodes &&
                        structureItem.number !== null &&
                        structureItem.number > 0 && (
                          <>
                            <IconButton
                              className={`structureIconButton${watches.length ? " isTracked" : ""}`}
                              disabled={
                                episodeWatchesQuery.isPending ||
                                episodeWatchesQuery.isError ||
                                quickWatchMutation.isPending
                              }
                              loading={
                                quickWatchMutation.isPending &&
                                quickWatchMutation.variables.episode.id === structureItem.id
                              }
                              loadingLabel="시청 기록 저장 중"
                              label={`${structureItem.title} ${watches.length ? "시청 기록 보기" : "지금 시청 완료"}`}
                              onClick={() =>
                                watches.length
                                  ? setSelectedEpisode(structureItem)
                                  : quickWatchMutation.mutate({ episode: structureItem, season: seasonNumber! })
                              }
                              title={watches.length ? "시청 기록 보기" : "지금 시청 완료"}
                            >
                              <FontAwesomeIcon icon={faCheck} />
                            </IconButton>
                            {!watches.length && (
                              <IconButton
                                className="structureIconButton"
                                disabled={
                                  episodeWatchesQuery.isPending ||
                                  episodeWatchesQuery.isError ||
                                  quickWatchMutation.isPending
                                }
                                label={`${structureItem.title} 시청 날짜 지정`}
                                onClick={() => setSelectedEpisode(structureItem)}
                                title="시청 날짜 지정"
                              >
                                <FontAwesomeIcon icon={faCalendarDays} />
                              </IconButton>
                            )}
                          </>
                        )
                      }
                      item={structureItem}
                      key={structureItem.id}
                      preferences={preferences}
                    >
                      {lastWatch && (
                        <button
                          className="episodeWatchSummary"
                          onClick={() => setSelectedEpisode(structureItem)}
                          type="button"
                        >
                          <OverflowText focusParent tooltip={`최근 ${formatEpisodeWatchTime(lastWatch, preferences)}${watches.length > 1 ? ` · ${watches.length}회 시청` : " · 시청 완료"}`}>
                            최근 {formatEpisodeWatchTime(lastWatch, preferences)}
                            {watches.length > 1 ? ` · ${watches.length}회 시청` : " · 시청 완료"}
                          </OverflowText>
                        </button>
                      )}
                    </StructureItemRow>
                  );
                })}
              </div>
            )}
            {!visibleItems.length && <p className="structureEmpty">아직 공개된 항목이 없습니다</p>}
            {visibleCount < structure.items.length && (
              <ActionButton className="structureMoreButton" onClick={() => setVisibleCount((count) => count + 24)}>
                더 보기
              </ActionButton>
            )}
          </div>
        )}
        {error && <Notice state="error">{error}</Notice>}
        {!!structure.related.length && (
          <RelatedMediaRail
            preferences={preferences}
            related={structure.related}
            provider={structure.provider}
            onOpenRelated={onOpenRelated}
          />
        )}
      </section>
      <DialogPresence>{selectedEpisode && seasonNumber !== null && seriesRecordId !== null && (
        <EpisodeWatchDialog
          entryId={seriesRecordId}
          episode={selectedEpisode}
          error={episodeWatchesQuery.error?.message}
          loading={episodeWatchesQuery.isLoading}
          mediaId={item.id}
          preferences={preferences}
          seasonNumber={seasonNumber}
          watches={(episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === selectedEpisode.number)}
          onClose={() => setSelectedEpisode(null)}
          onDeleted={(watchId) => {
            queryClient.setQueryData<EpisodeWatch[]>(queryKeys.library.episodeWatches(item.id, seasonNumber), (current) =>
              current?.filter((watch) => watch.id !== watchId)
            );
            showToast("에피소드 시청 기록을 삭제했습니다");
          }}
          onSaved={(watch) => {
            queryClient.setQueryData<EpisodeWatch[]>(queryKeys.library.episodeWatches(item.id, seasonNumber), (current) => {
              const next = [watch, ...(current ?? []).filter((item) => item.id !== watch.id)];
              return next.sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);
            });
            showToast("에피소드 시청 기록을 추가했습니다");
          }}
        />
      )}</DialogPresence>
    </>
  );
}
