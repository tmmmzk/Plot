import { SeasonNavigationSkeleton } from "./SeasonNavigation";
import { PosterCardSkeleton } from "../../components/poster/PosterSkeleton";
import { DragScrollRailSkeleton } from "../../components/scroll/DragScrollRailSkeleton";
import { DetailSection } from "../../components/ui/DetailSection";
import { LoadingAnnouncement, SkeletonBlock, SkeletonRegion } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import type { MediaType } from "../../types/media";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";

function FactSkeletonRows({ rows }: { rows: number }) {
  return Array.from({ length: rows }, (_, index) => (
    <div key={index}>
      <dt><SkeletonBlock className={detailStyles.skeletonFactLabel} /></dt>
      <dd><SkeletonBlock className={detailStyles.skeletonFactValue} /></dd>
    </div>
  ));
}

// About as many rows as a work of each kind fills, so the page below moves little when they arrive.
const typicalFactRows: Record<MediaType, number> = { anime: 11, book: 9, game: 8, manga: 9, movie: 10, tv: 11 };

export function factRowsFor(mediaType: MediaType) {
  return typicalFactRows[mediaType];
}

export function FactsSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <SkeletonRegion aria-label="작품 정보 로딩 중" as="dl" className={cx(detailStyles.factList, detailStyles.skeletonFactList)}>
      <FactSkeletonRows rows={rows} />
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
  return <SkeletonBlock className={detailStyles.skeletonOriginalTitle} />;
}

export function GenresSkeleton() {
  return (
    <div className={cx(heroStyles.genreList, detailStyles.skeletonGenres)}>
      {Array.from({ length: 4 }, (_, index) => <SkeletonBlock className={detailStyles.skeletonGenre} key={index} />)}
    </div>
  );
}

export function SynopsisSkeleton() {
  return (
    <div className={heroStyles.synopsis}>
      <div className={cx(heroStyles.synopsisPreview, detailStyles.skeletonSynopsis)}>
        <SkeletonBlock className={detailStyles.skeletonSynopsisLine} />
        <SkeletonBlock className={detailStyles.skeletonSynopsisLine} />
        <SkeletonBlock className={cx(detailStyles.skeletonSynopsisLine, detailStyles.skeletonSynopsisLineShort)} />
      </div>
    </div>
  );
}

export function ScoreCardsSkeleton({ count = 1 }: { count?: number }) {
  return (
    <div className={cx(heroStyles.scores, heroStyles.skeletonScores)}>
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className={heroStyles.scoreCard} key={index} />)}
    </div>
  );
}

export function DetailSkeleton({ variant = "library", season = false }: { variant?: "library" | "catalog"; season?: boolean }) {
  const isLibrary = variant === "library";
  return (
    <SkeletonRegion as="section" className={cx(detailStyles.screen, detailStyles.skeletonScreen)}>
      <LoadingAnnouncement>상세 정보를 불러오는 중입니다</LoadingAnnouncement>
      <header className={cx(heroStyles.hero, heroStyles.hasBackdrop)}>
        <div aria-hidden="true" className={heroStyles.media}><BackdropSkeleton /></div>
        <div className={heroStyles.content}>
          <HeroPosterSkeleton />
          <div className={heroStyles.copy}>
            <div className={cx(heroStyles.heading, detailStyles.skeletonHeadingCopy)}>
              <div className={heroStyles.headingRow}>
                <SkeletonBlock className={detailStyles.skeletonTitle} />
                {season && <div className={heroStyles.headingContent}><SeasonNavigationSkeleton /></div>}
              </div>
              <OriginalTitleSkeleton />
            </div>
            <GenresSkeleton />
            <SynopsisSkeleton />
            <div className={heroStyles.footer}>
              <ScoreCardsSkeleton count={isLibrary ? 2 : 1} />
              <div className={heroStyles.actions}>
                <SkeletonBlock className={isLibrary ? cx(heroStyles.status, detailStyles.skeletonStatusAction) : cx(heroStyles.skeletonAction, detailStyles.catalogPrimaryAction, detailStyles.skeletonStatusAction)} />
                <SkeletonBlock className={detailStyles.skeletonIconAction} />
                {isLibrary && <>
                  <SkeletonBlock className={detailStyles.skeletonIconAction} />
                  <SkeletonBlock className={detailStyles.skeletonIconAction} />
                </>}
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className={cx(detailStyles.body, isLibrary ? detailStyles.libraryDetailBody : detailStyles.catalogDetailBody)}>
        {isLibrary && <div className={detailStyles.primary}>
          <DetailSection className={detailStyles.recordsSection}>
            <div className={detailStyles.sectionHeading}>
              <SkeletonBlock className={detailStyles.skeletonSectionTitle} />
              <div className={detailStyles.headingActions}>
                <SkeletonBlock className={detailStyles.skeletonHistoryAction} />
                <SkeletonBlock className={detailStyles.skeletonSquareAction} />
              </div>
            </div>
            <div className={cx(detailStyles.recordRail, detailStyles.skeletonRecordRail)}>
              {Array.from({ length: 3 }, (_, index) => (
                <article className={cx(detailStyles.recordCard, detailStyles.skeletonRecordCard)} key={index}>
                  <SkeletonBlock className={detailStyles.skeletonRecordTitle} />
                  <SkeletonBlock className={detailStyles.skeletonRecordText} />
                  <SkeletonBlock className={cx(detailStyles.skeletonRecordText, detailStyles.skeletonRecordTextShort)} />
                </article>
              ))}
            </div>
          </DetailSection>
        </div>}
        <div className={detailStyles.aside}>
          <DetailSection className={detailStyles.factsSection}>
            <SkeletonBlock className={detailStyles.skeletonSectionTitle} />
            <dl className={cx(detailStyles.factList, detailStyles.skeletonFactList)}>
              <FactSkeletonRows rows={7} />
            </dl>
          </DetailSection>
        </div>
      </div>
    </SkeletonRegion>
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

// The episode rows alone, for a season whose episodes are still on their way under a heading already shown.
export function EpisodeRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonRegion aria-label="에피소드 로딩 중" className={structureStyles.episodeList}>
      {Array.from({ length: rows }, (_, index) => (
        <article className={structureStyles.episode} key={index}>
          <div className={structureStyles.episodeMedia}>
            <SkeletonBlock className={structureStyles.episodeStill} />
          </div>
          <div className={structureStyles.episodeCopy}>
            <SkeletonBlock className={structureStyles.skeletonNumberLabel} />
            <SkeletonBlock className={structureStyles.skeletonTitle} />
            <SkeletonBlock className={structureStyles.skeletonMeta} />
          </div>
          <SkeletonBlock className={structureStyles.skeletonDescription} />
        </article>
      ))}
    </SkeletonRegion>
  );
}

function StructureListSkeleton({ kind, rows }: { kind: "editions" | "episodes"; rows: number }) {
  if (kind === "episodes") return (
    <div className={structureStyles.block}>
      <div className={structureStyles.heading}><h2>에피소드</h2></div>
      <EpisodeRowsSkeleton rows={rows} />
    </div>
  );
  return (
    <div className={structureStyles.block}>
      <div className={structureStyles.heading}><h2>판본</h2></div>
      <div className={structureStyles.itemList}>
        {Array.from({ length: rows }, (_, index) => (
          <article className={structureStyles.item} key={index}>
            <SkeletonBlock className={structureStyles.skeletonMedia} />
            <SkeletonBlock className={structureStyles.skeletonNumber} />
            <div className={structureStyles.skeletonCopy}>
              <SkeletonBlock className={structureStyles.skeletonTitle} />
              <SkeletonBlock className={structureStyles.skeletonMeta} />
              <SkeletonBlock className={structureStyles.skeletonDescription} />
            </div>
            <div className={structureStyles.itemActions}>
              <SkeletonBlock className={structureStyles.skeletonAction} />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

export function StructureSkeleton({
  mediaType,
  rows = 4,
  seasonDetail = false
}: {
  mediaType: string;
  rows?: number;
  seasonDetail?: boolean;
}) {
  return (
    <SkeletonRegion as="section" className={cx(structureStyles.section, mediaType === "book" && structureStyles.editions)}>
      <LoadingAnnouncement>작품 구성을 불러오는 중입니다</LoadingAnnouncement>
      {mediaType === "tv" ? (
        seasonDetail ? (
          <>
            <StructureListSkeleton kind="episodes" rows={rows} />
            <CompactPosterRailSkeleton title="추천 및 연관 작품" />
          </>
        ) : (
          <>
            <CompactPosterRailSkeleton controls="responsive" count={5} title="시즌" />
            <CompactPosterRailSkeleton title="추천 및 연관 작품" />
          </>
        )
      ) : mediaType === "book" ? (
        <StructureListSkeleton kind="editions" rows={rows} />
      ) : (
        <CompactPosterRailSkeleton title="추천 및 연관 작품" />
      )}
    </SkeletonRegion>
  );
}
