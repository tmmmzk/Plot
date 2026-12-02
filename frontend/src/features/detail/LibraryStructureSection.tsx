import { useT } from "../../i18n";
import { StructureSkeleton } from "./DetailSkeleton";
import { useEffect, useState } from "react";

import { ActionButton, LoadError, LoadingSpinner, Notice } from "../../components/ui";
import { getSeasonTrackingSummary, sortRecords } from "../../lib/librarySelectors";
import type { MediaItem, MediaStructure, TrackingRecord } from "../../types/library";
import type { ItemSummary } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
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
  onRetry,
  retrying,
  preferences,
  seasonTrackings,
  structure
}: {
  error?: string;
  fetching: boolean;
  item: MediaItem;
  loading: boolean;
  onOpenRelated: (work: ItemSummary) => void;
  onOpenSeason: (season: string) => void;
  // Asks for what failed again.
  onRetry: () => void;
  // While that read is on its way, so the retry waits for it rather than starting it over.
  retrying: boolean;
  preferences: UserPreferences;
  seasonTrackings: TrackingRecord[];
  structure?: MediaStructure;
}) {
  const t = useT();
  const [visibleCount, setVisibleCount] = useState(24);
  useEffect(() => setVisibleCount(24), [structure?.selected_group, structure?.items.length]);

  if (loading && !structure)
    return <StructureSkeleton mediaType={item.media_type} />;
  if (error && !structure)
    return (
      <section className={structureStyles.section}>
        <LoadError disabled={retrying} message={error} onRetry={onRetry} />
      </section>
    );
  if (!structure || (!structure.groups.length && !structure.items.length && !structure.related.length)) return null;

  if (item.media_type === "tv" && structure.groups.length > 0) {
    return (
      <section className={structureStyles.section}>
        <SeasonRail
          groups={structure.groups}
          posterUrl={item.images.poster.url}
          preferences={preferences}
          workTitles={[item.title, item.original_title]}
          onOpen={onOpenSeason}
          summary={(group) => {
            const tracking = sortRecords(
              seasonTrackings.filter((record) => record.scope.season_number === group.number)
            )[0];
            return tracking ? getSeasonTrackingSummary(t, tracking) : undefined;
          }}
        />
        {error && <LoadError disabled={retrying} message={error} onRetry={onRetry} />}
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

  const itemLabel = structure.kind === "episodes" ? t("media.formats.episode") : structure.kind === "editions" ? t("detail.structure.editions") : t("detail.structure.heading");
  const visibleItems = structure.items.slice(0, visibleCount);
  return (
    <>
      <section className={cx(structureStyles.section, structure.kind === "editions" && structureStyles.editions)}>
        {(!!structure.groups.length || !!structure.items.length) && (
          <div className={structureStyles.block}>
            <div className={structureStyles.heading}>
              <h2>
                {itemLabel}
                {fetching && <LoadingSpinner className={structureStyles.loadingIcon} label={t("detail.structure.refreshing")} />}
              </h2>
            </div>
            {!!visibleItems.length && (
              <div className={structure.kind === "episodes" ? structureStyles.episodeList : structureStyles.itemList}>
                {visibleItems.map((structureItem) => {
                  const Row = structure.kind === "episodes" ? EpisodeRow : StructureItemRow;
                  return <Row item={structureItem} key={structureItem.id} preferences={preferences} />;
                })}
              </div>
            )}
            {!visibleItems.length && <Notice>{t("detail.structure.empty")}</Notice>}
            {visibleCount < structure.items.length && (
              <ActionButton className={structureStyles.moreButton} onClick={() => setVisibleCount((count) => count + 24)}>
                {t("detail.structure.more")}</ActionButton>
            )}
          </div>
        )}
        {error && <LoadError disabled={retrying} message={error} onRetry={onRetry} />}
        {!!structure.related.length && (
          <RelatedMediaRail
            preferences={preferences}
            related={structure.related}
            onOpenRelated={onOpenRelated}
          />
        )}
      </section>
    </>
  );
}
