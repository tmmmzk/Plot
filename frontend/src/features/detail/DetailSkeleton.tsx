import { useT } from "../../i18n";
import { PosterCardSkeleton } from "../../components/poster/PosterSkeleton";
import { DragScrollRailSkeleton } from "../../components/scroll/DragScrollRailSkeleton";
import { SkeletonBlock, SkeletonLine, SkeletonRegion } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import type { StoredMediaType } from "../../types/media";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";

// About as many rows as a work of each kind fills, so the page below moves little when they arrive.
const typicalFactRows: Record<string, number> = { anime: 11, book: 9, game: 8, manga: 9, movie: 10, tv: 11 };

// A season has only some of its series' facts.
export function factRowsFor(mediaType: StoredMediaType, season: boolean) {
  return season ? 7 : typicalFactRows[mediaType] ?? 9;
}

export function FactsSkeleton({ rows }: { rows: number }) {
  return (
    <SkeletonRegion as="dl" className={cx(detailStyles.factList, detailStyles.skeletonFactList)}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index}>
          <dt><SkeletonLine className={detailStyles.skeletonFactLabel} /></dt>
          <dd><SkeletonLine className={detailStyles.skeletonFactValue} /></dd>
        </div>
      ))}
    </SkeletonRegion>
  );
}

// Pieces of the hero a page shows in place while the work's details or a season have not arrived.
export function BackdropSkeleton() {
  return <SkeletonBlock className={detailStyles.skeletonBackdrop} />;
}

export function HeroPosterSkeleton() {
  return <SkeletonBlock className={heroStyles.poster} />;
}

export function OriginalTitleSkeleton() {
  return <p className={heroStyles.originalTitle}><SkeletonLine className={detailStyles.skeletonOriginalTitle} /></p>;
}

export function GenresSkeleton() {
  return (
    <div className={heroStyles.genreList}>
      {Array.from({ length: 4 }, (_, index) => <SkeletonBlock className={detailStyles.skeletonGenre} key={index} />)}
    </div>
  );
}

export function SynopsisSkeleton() {
  return (
    <div className={heroStyles.synopsis}>
      <div className={heroStyles.synopsisSkeleton}>
        <SkeletonBlock className={detailStyles.skeletonSynopsisLine} />
        <SkeletonBlock className={detailStyles.skeletonSynopsisLine} />
        <SkeletonBlock className={cx(detailStyles.skeletonSynopsisLine, detailStyles.skeletonSynopsisLineShort)} />
      </div>
    </div>
  );
}

export function StatusActionSkeleton() {
  return <SkeletonBlock className={cx(heroStyles.status, detailStyles.skeletonStatusAction)} />;
}

// A record card, drawn in the records section's own rail while the work's records are on their way.
export function RecordCardSkeleton() {
  return (
    <SkeletonRegion aria-hidden="true" as="article" className={detailStyles.recordCard} sweep={false}>
      <header><SkeletonLine as="strong" className={detailStyles.skeletonRecordTitle} /></header>
      <SkeletonLine className={detailStyles.skeletonRecordText} />
      <SkeletonLine className={cx(detailStyles.skeletonRecordText, detailStyles.skeletonRecordTextShort)} />
    </SkeletonRegion>
  );
}

export function ScoreCardsSkeleton({ count = 1 }: { count?: number }) {
  return (
    <div className={cx(heroStyles.scores, heroStyles.skeletonScores)}>
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className={heroStyles.scoreCard} key={index} />)}
    </div>
  );
}

function CompactPosterRailSkeleton({
  controls = "always",
  count = 7,
  title
}: {
  controls?: "always" | "responsive";
  count?: number;
  title: string;
}) {
  return (
    <div className={structureStyles.block}>
      <DragScrollRailSkeleton
        heading={<h2>{title}</h2>}
        headingClassName={structureStyles.heading}
        actionsClassName={controls === "responsive" ? detailStyles.relatedMediaSkeletonResponsiveControls : undefined}
        controls={<>
          <SkeletonBlock className={detailStyles.relatedMediaSkeletonControl} />
          <SkeletonBlock className={detailStyles.relatedMediaSkeletonControl} />
        </>}
        className={detailStyles.relatedMediaRail}
        locked
      >
        {Array.from({ length: count }, (_, index) => <PosterCardSkeleton inRail key={index} />)}
      </DragScrollRailSkeleton>
    </div>
  );
}

// About as many episodes as a season has, up to as many as a season page shows at once.
export function episodeRowsFor(itemCount?: number | null) {
  return Math.min(itemCount || 10, 24);
}

function EpisodeRowsSkeleton({ rows }: { rows: number }) {
  return (
    <SkeletonRegion className={structureStyles.episodeList}>
      {Array.from({ length: rows }, (_, index) => (
        <article className={structureStyles.episode} key={index}>
          <div className={structureStyles.episodeMedia}>
            <SkeletonBlock className={structureStyles.episodeStill} />
          </div>
          <div className={structureStyles.episodeCopy}>
            <SkeletonLine className={cx(structureStyles.episodeNumber, structureStyles.skeletonNumberLabel)} />
            <SkeletonLine as="strong" className={cx(structureStyles.episodeTitle, structureStyles.skeletonTitle)} />
            <SkeletonLine as="div" className={cx(structureStyles.episodeFacts, structureStyles.skeletonMeta)} />
          </div>
          <div className={cx(structureStyles.episodeDescription, structureStyles.skeletonLines)}>
            <SkeletonLine className={structureStyles.skeletonDescription} />
            <SkeletonLine className={structureStyles.skeletonDescriptionShort} />
          </div>
        </article>
      ))}
    </SkeletonRegion>
  );
}

// The rows alone, for a season whose episodes are still on their way under a heading already shown.
export function GroupEpisodesSkeleton({ group, groups }: { group?: string; groups: { id: string; item_count?: number | null }[] }) {
  return <EpisodeRowsSkeleton rows={episodeRowsFor(groups.find(({ id }) => id === group)?.item_count)} />;
}

function StructureListSkeleton({ kind, rows }: { kind: "editions" | "episodes"; rows: number }) {
  const t = useT();
  if (kind === "episodes") return (
    <div className={structureStyles.block}>
      <div className={structureStyles.heading}><h2>{t("media.formats.episode")}</h2></div>
      <EpisodeRowsSkeleton rows={rows} />
    </div>
  );
  return (
    <div className={structureStyles.block}>
      <div className={structureStyles.heading}><h2>{t("detail.structure.editions")}</h2></div>
      <SkeletonRegion className={structureStyles.itemList}>
        {Array.from({ length: rows }, (_, index) => (
          <article className={structureStyles.item} key={index}>
            <SkeletonBlock className={structureStyles.skeletonMedia} />
            <SkeletonLine className={cx(structureStyles.number, structureStyles.skeletonNumber)} />
            <div>
              <SkeletonLine as="strong" className={structureStyles.skeletonTitle} />
              <SkeletonLine className={structureStyles.skeletonMeta} />
              <p><SkeletonLine className={structureStyles.skeletonDescriptionShort} /></p>
            </div>
            <div className={structureStyles.itemActions}>
              <SkeletonBlock className={structureStyles.skeletonAction} />
            </div>
          </article>
        ))}
      </SkeletonRegion>
    </div>
  );
}

export function StructureSkeleton({
  mediaType,
  seasonDetail = false
}: {
  mediaType: StoredMediaType;
  seasonDetail?: boolean;
}) {
  const t = useT();
  return (
    <SkeletonRegion announce={t("detail.loading.structure")} as="section" className={cx(structureStyles.section, mediaType === "book" && structureStyles.editions)} sweep={false}>
      {mediaType === "tv" ? (
        seasonDetail ? (
          <>
            <StructureListSkeleton kind="episodes" rows={episodeRowsFor()} />
            <CompactPosterRailSkeleton title={t("detail.structure.related")} />
          </>
        ) : (
          <>
            <CompactPosterRailSkeleton controls="responsive" count={5} title={t("media.formats.season")} />
            <CompactPosterRailSkeleton title={t("detail.structure.related")} />
          </>
        )
      ) : mediaType === "book" ? (
        <StructureListSkeleton kind="editions" rows={4} />
      ) : (
        <CompactPosterRailSkeleton title={t("detail.structure.related")} />
      )}
    </SkeletonRegion>
  );
}
