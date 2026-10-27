import { useEffect, useState } from "react";
import { ActionButton, Notice } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { MediaStructure } from "../../types/library";
import type { ItemSummary } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { StructureSkeleton } from "./DetailSkeleton";
import { RelatedMediaRail } from "./MediaOverview";
import { EpisodeRow, SeasonRail, StructureItemRow } from "./StructureContent";
import structureStyles from "./detail-structure.module.css";

export function CatalogStructureSection({
  error,
  loading,
  mediaType,
  onOpenRelated,
  onOpenSeason,
  posterUrl,
  preferences,
  season,
  structure
}: {
  error?: string;
  loading: boolean;
  mediaType: string;
  onOpenRelated: (work: ItemSummary) => void;
  onOpenSeason?: (season: string) => void;
  posterUrl: string;
  preferences: UserPreferences;
  season?: string;
  structure?: MediaStructure;
}) {
  const [visibleCount, setVisibleCount] = useState(24);
  useEffect(() => setVisibleCount(24), [season, structure?.selected_group]);

  if (loading && !structure) return <StructureSkeleton mediaType={mediaType} rows={4} />;
  if (error && !structure) return <section className={structureStyles.section}><Notice state="error">{error}</Notice></section>;
  if (!structure) return null;
  if (season !== undefined && structure.selected_group !== season) {
    return <section className={structureStyles.section}><Notice state="error">해당 시즌 정보를 찾지 못했습니다.</Notice></section>;
  }

  const showGroups = mediaType === "tv" && season === undefined && structure.groups.length > 0;
  const visibleItems = showGroups ? [] : structure.items.slice(0, visibleCount);
  if (season === undefined && !showGroups && !visibleItems.length && !structure.related.length && !error) return null;

  return (
    <section className={cx(structureStyles.section, structure.kind === "editions" && structureStyles.editions)}>
      {showGroups && onOpenSeason && (
        <SeasonRail groups={structure.groups} posterUrl={posterUrl} preferences={preferences} onOpen={onOpenSeason} />
      )}
      {(!!visibleItems.length || season !== undefined) && (
        <div className={structureStyles.block}>
          <div className={structureStyles.heading}><h2>{structure.kind === "editions" ? "판본" : structure.kind === "episodes" ? "에피소드" : "작품 구성"}</h2></div>
          {!visibleItems.length && <p className={structureStyles.empty}>아직 등록된 에피소드가 없습니다.</p>}
          <div className={structure.kind === "episodes" ? structureStyles.episodeList : structureStyles.itemList}>
            {visibleItems.map((item) => structure.kind === "episodes" ? <EpisodeRow item={item} key={item.id} preferences={preferences} /> : (
              <div key={item.id}>
                <StructureItemRow item={item} preferences={preferences} />
                {structure.provider === "open-library" && /^\/books\/OL\d+M$/.test(item.id) && (
                  <ActionButton size="compact" type="button" onClick={() => onOpenRelated({
                    source: { provider: structure.provider, id: item.id, url: item.external_url }, title: item.title, original_title: null,
                    media_type: "book", images: { poster: { url: item.image_url } }, release_year: null
                  })}>이 판본으로 기록</ActionButton>
                )}
              </div>
            ))}
          </div>
          {visibleCount < structure.items.length && <ActionButton className={structureStyles.moreButton} onClick={() => setVisibleCount((count) => count + 24)} type="button">더 보기</ActionButton>}
        </div>
      )}
      {error && <Notice state="error">{error}</Notice>}
      {!!structure.related.length && <RelatedMediaRail preferences={preferences} related={structure.related} onOpenRelated={onOpenRelated} />}
    </section>
  );
}
