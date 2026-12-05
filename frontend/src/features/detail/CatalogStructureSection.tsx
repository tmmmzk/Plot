import { useT } from "../../i18n";
import { useEffect, useState } from "react";
import { ActionButton, LoadError, Notice } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { MediaStructure, StructureItem } from "../../types/library";
import { storedMediaType } from "../../lib/mediaDefinitions";
import type { ItemSummary, StoredMediaType } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { GroupEpisodesSkeleton, StructureSkeleton } from "./DetailSkeleton";
import { RelatedMediaRail } from "./MediaOverview";
import { EpisodeRow, SeasonRail, StructureItemRow } from "./StructureContent";
import structureStyles from "./detail-structure.module.css";

export function CatalogStructureSection({
  error,
  items,
  loading,
  mediaType,
  onOpenRelated,
  onRetry,
  retrying,
  onOpenSeason,
  posterUrl,
  preferences,
  season,
  structure,
  workTitles
}: {
  error?: string;
  // On a season page, that season's episodes once its own response has arrived; the structure is the series'.
  items?: StructureItem[];
  loading: boolean;
  mediaType: StoredMediaType;
  onOpenRelated: (work: ItemSummary) => void;
  // Asks for what failed again.
  onRetry: () => void;
  // While that read is on its way, so the retry waits for it rather than starting it over.
  retrying: boolean;
  onOpenSeason?: (season: string) => void;
  posterUrl: string;
  preferences: UserPreferences;
  season?: string;
  structure?: MediaStructure;
  workTitles: (string | null)[];
}) {
  const t = useT();
  const [visibleCount, setVisibleCount] = useState(24);
  useEffect(() => setVisibleCount(24), [season, structure?.selected_group]);

  if (loading && !structure) return <StructureSkeleton mediaType={mediaType} seasonDetail={season !== undefined} />;
  if (error && !structure) return <section className={structureStyles.section}><LoadError disabled={retrying} message={error} onRetry={onRetry} /></section>;
  if (!structure) return null;

  const showGroups = mediaType === "tv" && season === undefined && structure.groups.length > 0;
  const shownItems = season === undefined ? structure.items : items ?? [];
  const visibleItems = showGroups ? [] : shownItems.slice(0, visibleCount);
  // A season page knows its episodes once its own response has arrived; a failed one leaves them unknown, not none.
  const itemsKnown = season === undefined || items !== undefined;
  const itemsLoading = !itemsKnown && !error;
  if (season === undefined && !showGroups && !visibleItems.length && !structure.related.length && !error) return null;

  return (
    <section className={cx(structureStyles.section, structure.kind === "editions" && structureStyles.editions)}>
      {showGroups && onOpenSeason && (
        <SeasonRail groups={structure.groups} posterUrl={posterUrl} preferences={preferences} workTitles={workTitles} onOpen={onOpenSeason} />
      )}
      {(!!visibleItems.length || season !== undefined) && (
        <div className={structureStyles.block}>
          <div className={structureStyles.heading}><h2>{structure.kind === "editions" ? t("detail.structure.editions") : structure.kind === "episodes" ? t("media.formats.episode") : t("detail.structure.heading")}</h2></div>
          {itemsLoading && <GroupEpisodesSkeleton group={season} groups={structure.groups} />}
          {itemsKnown && !visibleItems.length && <Notice>{t("detail.structure.noRegisteredEpisodes")}</Notice>}
          {!!visibleItems.length && <div className={structure.kind === "episodes" ? structureStyles.episodeList : structureStyles.itemList}>
            {visibleItems.map((item) => structure.kind === "episodes" ? <EpisodeRow item={item} key={item.id} preferences={preferences} /> : (
              <StructureItemRow
                actions={structure.provider === "open-library" && /^\/books\/OL\d+M$/.test(item.id) && (
                  <ActionButton size="compact" type="button" onClick={() => onOpenRelated({
                    source: { provider: structure.provider, id: item.id, url: item.external_url }, title: item.title, original_title: null,
                    media_type: storedMediaType("book"), images: { poster: { url: item.image_url } }, release_year: null
                  })}>{t("detail.structure.recordEdition")}</ActionButton>
                )}
                item={item}
                key={item.id}
                preferences={preferences}
              />
            ))}
          </div>}
          {visibleCount < shownItems.length && <ActionButton className={structureStyles.moreButton} onClick={() => setVisibleCount((count) => count + 24)} type="button">{t("detail.structure.more")}</ActionButton>}
        </div>
      )}
      {error && <LoadError disabled={retrying} message={error} onRetry={onRetry} />}
      {!!structure.related.length && <RelatedMediaRail preferences={preferences} related={structure.related} onOpenRelated={onOpenRelated} />}
    </section>
  );
}
