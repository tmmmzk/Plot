import { StructureSkeleton } from "./DetailSkeleton";
import { faCalendarDays, faCheck } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { createEpisodeWatch, listEpisodeWatches } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, IconButton, LoadingSpinner, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { applyEpisodeWatchChange } from "../../lib/trackingCache";
import { getSeasonTrackingSummary, sortRecords } from "../../lib/librarySelectors";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaItem, MediaStructure, StructureItem, TrackingRecord } from "../../types/library";
import type { ItemSummary } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { EpisodeWatchDialog, formatEpisodeWatchTime } from "../tracking/TrackingActivityDialogs";
import { RelatedMediaRail } from "./MediaOverview";
import { EpisodeRow, SeasonRail, StructureItemRow } from "./StructureContent";
import { cx } from "../../lib/cx";
import structureStyles from "./detail-structure.module.css";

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
  onOpenRelated: (work: ItemSummary) => void;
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
    onSuccess: (change) => {
      void applyEpisodeWatchChange(queryClient, change);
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
      <section className={structureStyles.section}>
        <Notice state="error">{error}</Notice>
      </section>
    );
  if (!structure || (!structure.groups.length && !structure.items.length && !structure.related.length)) return null;

  if (item.media_type === "tv" && structure.groups.length > 0 && !seasonDetail) {
    return (
      <section className={structureStyles.section}>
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
      <section className={cx(structureStyles.section, structure.kind === "editions" && structureStyles.editions)}>
        {(!!structure.groups.length || !!structure.items.length) && (
          <div className={structureStyles.block}>
            <div className={structureStyles.heading}>
              <h2>
                {itemLabel}
                {fetching && <LoadingSpinner className={structureStyles.loadingIcon} label="작품 구성 갱신 중" />}
              </h2>
            </div>
            {canTrackEpisodes && episodeWatchesQuery.error && (
              <Notice state="error">
                {episodeWatchesQuery.error.message}
                <ActionButton onClick={() => episodeWatchesQuery.refetch()}>다시 시도</ActionButton>
              </Notice>
            )}
            {!!visibleItems.length && (
              <div className={structure.kind === "episodes" ? structureStyles.episodeList : structureStyles.itemList}>
                {visibleItems.map((structureItem) => {
                  const watches =
                    structureItem.number === null
                      ? []
                      : (episodeWatchesQuery.data ?? []).filter(
                          (watch) => watch.episode_number === structureItem.number
                        );
                  const lastWatch = watches[0];
                  const Row = structure.kind === "episodes" ? EpisodeRow : StructureItemRow;
                  return (
                    <Row
                      actions={
                        canTrackEpisodes &&
                        structureItem.number !== null &&
                        structureItem.number > 0 && (
                          <>
                            <IconButton
                              className={cx(structureStyles.iconButton, watches.length ? structureStyles.isTracked : "")}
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
                                className={structureStyles.iconButton}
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
                          className={structureStyles.episodeWatchSummary}
                          onClick={() => setSelectedEpisode(structureItem)}
                          type="button"
                        >
                          <OverflowText focusParent tooltip={`최근 ${formatEpisodeWatchTime(lastWatch, preferences)}${watches.length > 1 ? ` · ${watches.length}회 시청` : " · 시청 완료"}`}>
                            최근 {formatEpisodeWatchTime(lastWatch, preferences)}
                            {watches.length > 1 ? ` · ${watches.length}회 시청` : " · 시청 완료"}
                          </OverflowText>
                        </button>
                      )}
                    </Row>
                  );
                })}
              </div>
            )}
            {!visibleItems.length && <p className={structureStyles.empty}>아직 공개된 항목이 없습니다</p>}
            {visibleCount < structure.items.length && (
              <ActionButton className={structureStyles.moreButton} onClick={() => setVisibleCount((count) => count + 24)}>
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
          preferences={preferences}
          seasonNumber={seasonNumber}
          watches={(episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === selectedEpisode.number)}
          onClose={() => setSelectedEpisode(null)}
          onDeleted={() => showToast("에피소드 시청 기록을 삭제했습니다")}
          onSaved={() => showToast("에피소드 시청 기록을 추가했습니다")}
        />
      )}</DialogPresence>
    </>
  );
}
