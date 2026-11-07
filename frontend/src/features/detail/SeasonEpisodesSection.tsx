import { useT } from "../../i18n";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { listEpisodeWatches } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, LoadingSpinner, Notice } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaItem, MediaStructure, StructureItem } from "../../types/library";
import type { ItemSummary } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { EpisodeWatchDialog } from "../tracking/TrackingActivityDialogs";
import { GroupEpisodesSkeleton, StructureSkeleton } from "./DetailSkeleton";
import { RelatedMediaRail } from "./MediaOverview";
import { EpisodeRow } from "./StructureContent";
import structureStyles from "./detail-structure.module.css";

export function SeasonEpisodesSection({
  error,
  fetching,
  item,
  items,
  onOpenRelated,
  onRetry,
  preferences,
  seasonNumber,
  selectedGroup,
  seriesRecordId,
  structure
}: {
  error?: string;
  fetching: boolean;
  item: MediaItem;
  // This season's episodes, once its own response has arrived.
  items?: StructureItem[];
  onOpenRelated: (work: ItemSummary) => void;
  // Asks for the season again after its response failed.
  onRetry: () => void;
  preferences: UserPreferences;
  seasonNumber: number | null;
  selectedGroup: string;
  // Episode watches belong to the series record the season records sit under.
  seriesRecordId: number | null;
  // The series' structure: its kind and related works.
  structure?: MediaStructure;
}) {
  const t = useT();
  const { showToast } = useToast();
  const [visibleCount, setVisibleCount] = useState(24);
  const [selectedEpisode, setSelectedEpisode] = useState<StructureItem | null>(null);
  const canTrackEpisodes =
    seasonNumber !== null &&
    seriesRecordId !== null &&
    structure?.kind === "episodes" &&
    items !== undefined;
  const episodeWatchesQuery = useQuery({
    queryKey: queryKeys.library.episodeWatches(item.id, seasonNumber ?? undefined),
    queryFn: ({ signal }) => listEpisodeWatches(item.id, seasonNumber!, signal),
    enabled: canTrackEpisodes
  });

  useEffect(() => setVisibleCount(24), [selectedGroup]);
  useEffect(() => setSelectedEpisode(null), [seasonNumber]);

  if (!structure && !error)
    return <StructureSkeleton mediaType={item.media_type} seasonDetail />;
  if (!structure)
    return (
      <section className={structureStyles.section}>
        <Notice state="error">{error}<ActionButton onClick={onRetry}>{t("detail.retry")}</ActionButton></Notice>
      </section>
    );
  const visibleItems = (items ?? []).slice(0, visibleCount);
  return (
    <>
      {/* Seasons come only with a TV series' episodes, so a season page lists episodes. */}
      <section className={structureStyles.section}>
        <div className={structureStyles.block}>
          <div className={structureStyles.heading}>
            <h2>
              {t("media.formats.episode")}{fetching && <LoadingSpinner className={structureStyles.loadingIcon} label={t("detail.structure.refreshing")} />}
            </h2>
          </div>
          {canTrackEpisodes && episodeWatchesQuery.error && (
            <Notice state="error">
              {episodeWatchesQuery.error.message}
              <ActionButton onClick={() => episodeWatchesQuery.refetch()}>{t("detail.retry")}</ActionButton>
            </Notice>
          )}
          {!!visibleItems.length && (
            <div className={structureStyles.episodeList}>
              {visibleItems.map((structureItem) => {
                const watches = structureItem.number === null
                  ? []
                  : (episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === structureItem.number);
                const trackable = canTrackEpisodes && structureItem.number !== null && structureItem.number > 0;
                // The card opens the episode's tracking, where a watch is added (now by default) or given a date.
                // Whether it was watched shows on its still.
                return (
                  <EpisodeRow
                    item={structureItem}
                    key={structureItem.id}
                    onOpen={trackable ? () => setSelectedEpisode(structureItem) : undefined}
                    openDisabled={episodeWatchesQuery.isPending || episodeWatchesQuery.isError}
                    preferences={preferences}
                    watchCount={canTrackEpisodes ? watches.length : undefined}
                  />
                );
              })}
            </div>
          )}
          {items === undefined && !error && <GroupEpisodesSkeleton group={selectedGroup} groups={structure.groups} />}
          {items !== undefined && !visibleItems.length && <p className={structureStyles.empty}>{t("detail.structure.empty")}</p>}
          {items !== undefined && visibleCount < items.length && (
            <ActionButton className={structureStyles.moreButton} onClick={() => setVisibleCount((count) => count + 24)}>
              {t("detail.structure.more")}</ActionButton>
          )}
        </div>
        {error && <Notice state="error">{error}<ActionButton onClick={onRetry}>{t("detail.retry")}</ActionButton></Notice>}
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
          onDeleted={() => showToast(t("detail.episodes.deleted"))}
          onSaved={() => showToast(t("detail.episodes.saved"))}
        />
      )}</DialogPresence>
    </>
  );
}
