import { DragScrollRailSkeleton } from "../../components/scroll/DragScrollRailSkeleton";
import { LoadingAnnouncement, SkeletonBlock } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";

function FactSkeletonRows({ rows }: { rows: number }) {
  return Array.from({ length: rows }, (_, index) => (
    <div key={index}>
      <dt><SkeletonBlock /></dt>
      <dd><SkeletonBlock /></dd>
    </div>
  ));
}

export function FactsSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <dl aria-busy="true" aria-label="작품 정보 로딩 중" className={cx(detailStyles.factList, detailStyles.skeletonFactList, "skeletonRegion")}>
      <FactSkeletonRows rows={rows} />
    </dl>
  );
}

export function DetailSkeleton({ variant = "library" }: { variant?: "library" | "catalog" }) {
  const isLibrary = variant === "library";
  return (
    <section aria-busy="true" className={cx(detailStyles.screen, "detailSkeleton", "skeletonRegion", isLibrary ? "" : " catalogDetailScreen")}>
      <LoadingAnnouncement>상세 정보를 불러오는 중입니다</LoadingAnnouncement>
      <header className={cx(heroStyles.hero, heroStyles.hasBackdrop, "detailSkeletonHero")}>
        <div aria-hidden="true" className={heroStyles.media}><SkeletonBlock className={detailStyles.skeletonBackdrop} /></div>
        <div className={heroStyles.content}>
          <SkeletonBlock className={heroStyles.poster} />
          <div className={heroStyles.copy}>
            <div className={cx(heroStyles.heading, detailStyles.skeletonHeadingCopy)}>
              <SkeletonBlock className={detailStyles.skeletonTitle} />
              <SkeletonBlock className={detailStyles.skeletonOriginalTitle} />
            </div>
            <div className={cx(heroStyles.genreList, detailStyles.skeletonGenres)}>
              {Array.from({ length: 4 }, (_, index) => <SkeletonBlock className={detailStyles.skeletonGenre} key={index} />)}
            </div>
            <div className={cx(heroStyles.synopsisPreview, detailStyles.skeletonSynopsis)}>
              <SkeletonBlock />
              <SkeletonBlock />
              <SkeletonBlock className="isShort" />
            </div>
            <SkeletonBlock className={cx(heroStyles.readMoreButton, detailStyles.skeletonReadMore)} />
            <div className={heroStyles.footer}>
              {isLibrary && <div className={cx(heroStyles.scores, heroStyles.skeletonScores)}>
                <SkeletonBlock className={heroStyles.scoreCard} />
                <SkeletonBlock className={heroStyles.scoreCard} />
              </div>}
              <div className={cx(heroStyles.actions, "detailSkeletonHeroActions")}>
                <SkeletonBlock className={isLibrary ? cx(heroStyles.status, detailStyles.skeletonStatusAction) : cx("actionButton", detailStyles.catalogPrimaryAction, detailStyles.skeletonStatusAction)} />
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

      <div className={cx(detailStyles.body, isLibrary ? detailStyles.libraryDetailBody : detailStyles.catalogDetailBody, "detailSkeletonBody")}>
        {isLibrary && <div className={detailStyles.primary}>
          <section className={cx(detailStyles.recordsSection, "detailSection")}>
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
                  <SkeletonBlock className={cx(detailStyles.skeletonRecordText, "isShort")} />
                </article>
              ))}
            </div>
          </section>
        </div>}
        <div className={detailStyles.aside}>
          <section className={cx(detailStyles.factsSection, "detailSection")}>
            <SkeletonBlock className={detailStyles.skeletonSectionTitle} />
            <dl className={cx(detailStyles.factList, detailStyles.skeletonFactList)}>
              <FactSkeletonRows rows={7} />
            </dl>
          </section>
        </div>
      </div>
    </section>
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
    <div className={cx(structureStyles.block, "compactPosterRailSkeleton")}>
      <DragScrollRailSkeleton
        heading={<h2>{title}</h2>}
        headingClassName={structureStyles.heading}
        actionsClassName={controls === "responsive" ? detailStyles.relatedMediaSkeletonResponsiveControls : undefined}
        controls={<>
              <SkeletonBlock className={detailStyles.relatedMediaSkeletonControl} />
              <SkeletonBlock className={detailStyles.relatedMediaSkeletonControl} />
            </>}
        className={cx(detailStyles.relatedMediaRail, detailStyles.relatedMediaSkeletonRail)}
      >
            {Array.from({ length: count }, (_, index) => (
              <div aria-hidden="true" data-related-media-card="" className={cx(detailStyles.relatedMediaCard, detailStyles.relatedMediaSkeletonCard)} key={index}>
                <span className="relatedMediaSkeletonPoster skeletonBlock" />
                <strong><SkeletonBlock className={detailStyles.relatedMediaSkeletonTitle} /></strong>
                <em><SkeletonBlock className={detailStyles.relatedMediaSkeletonMeta} /></em>
              </div>
            ))}
          </DragScrollRailSkeleton>
    </div>
  );
}

function StructureListSkeleton({ kind, rows }: { kind: "editions" | "episodes"; rows: number }) {
  const heading = kind === "episodes" ? "에피소드" : "판본";
  return (
    <div className={structureStyles.block}>
      <div data-structure-heading="" className={structureStyles.heading}>
        <h2>{heading}</h2>
        {kind === "episodes" && <SkeletonBlock className={structureStyles.skeletonSelect} />}
      </div>
      <div className={structureStyles.itemList}>
        {Array.from({ length: rows }, (_, index) => (
          <article className={cx(structureStyles.item, "structureSkeletonItem")} key={index}>
            <SkeletonBlock className={structureStyles.skeletonMedia} />
            <SkeletonBlock className={structureStyles.skeletonNumber} />
            <div className={structureStyles.skeletonCopy}>
              <SkeletonBlock className={structureStyles.skeletonTitle} />
              <SkeletonBlock className={structureStyles.skeletonMeta} />
              <SkeletonBlock className={structureStyles.skeletonDescription} />
            </div>
            <div className={structureStyles.itemActions}>
              {Array.from({ length: kind === "episodes" ? 2 : 1 }, (_, actionIndex) => (
                <SkeletonBlock className={structureStyles.skeletonAction} key={actionIndex} />
              ))}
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
  if (mediaType === "boardgame" || mediaType === "comic") return null;

  const structureClass = mediaType === "tv"
    ? seasonDetail ? "structure-episodes" : "structure-seasons"
    : mediaType === "book" ? structureStyles["structure-editions"] : "structure-series";

  return (
    <section aria-busy="true" className={cx(structureStyles.section, structureClass, "structureSkeleton", "skeletonRegion")}>
      <LoadingAnnouncement>작품 구성을 불러오는 중입니다</LoadingAnnouncement>
      {mediaType === "tv" ? (
        seasonDetail ? (
          <>
            <StructureListSkeleton kind="episodes" rows={rows} />
            <CompactPosterRailSkeleton title="추천 및 연관 작품" />
          </>
        ) : (
          <>
            <CompactPosterRailSkeleton controls="responsive" count={5} title="TV 시즌" />
            <CompactPosterRailSkeleton title="추천 및 연관 작품" />
          </>
        )
      ) : mediaType === "book" ? (
        <StructureListSkeleton kind="editions" rows={rows} />
      ) : (
        <CompactPosterRailSkeleton title="추천 및 연관 작품" />
      )}
    </section>
  );
}
