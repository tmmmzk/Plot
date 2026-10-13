import { LoadingAnnouncement, SkeletonBlock } from "../../components/ui/Skeleton";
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
    <dl aria-busy="true" aria-label="작품 정보 로딩 중" className={[detailStyles.factList, detailStyles.skeletonFactList, "skeletonRegion"].filter(Boolean).join(" ")}>
      <FactSkeletonRows rows={rows} />
    </dl>
  );
}

export function DetailSkeleton({ variant = "library" }: { variant?: "library" | "catalog" }) {
  const isLibrary = variant === "library";
  return (
    <section aria-busy="true" className={[detailStyles.screen, "detailSkeleton", "skeletonRegion", isLibrary ? "" : " catalogDetailScreen"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>상세 정보를 불러오는 중입니다</LoadingAnnouncement>
      <header className={[heroStyles.hero, heroStyles.hasBackdrop, "detailSkeletonHero"].filter(Boolean).join(" ")}>
        <div aria-hidden="true" className={heroStyles.media}><SkeletonBlock className={detailStyles.skeletonBackdrop} /></div>
        <div className={heroStyles.content}>
          <SkeletonBlock className={heroStyles.poster} />
          <div className={heroStyles.copy}>
            <div className={[heroStyles.heading, detailStyles.skeletonHeadingCopy].filter(Boolean).join(" ")}>
              <SkeletonBlock className={detailStyles.skeletonTitle} />
              <SkeletonBlock className={detailStyles.skeletonOriginalTitle} />
            </div>
            <div className={[heroStyles.genreList, detailStyles.skeletonGenres].filter(Boolean).join(" ")}>
              {Array.from({ length: 4 }, (_, index) => <SkeletonBlock className={detailStyles.skeletonGenre} key={index} />)}
            </div>
            <div className={[heroStyles.synopsisPreview, detailStyles.skeletonSynopsis].filter(Boolean).join(" ")}>
              <SkeletonBlock />
              <SkeletonBlock />
              <SkeletonBlock className="isShort" />
            </div>
            <SkeletonBlock className={[heroStyles.readMoreButton, detailStyles.skeletonReadMore].filter(Boolean).join(" ")} />
            <div className={heroStyles.footer}>
              {isLibrary && <div className={[heroStyles.scores, heroStyles.skeletonScores].filter(Boolean).join(" ")}>
                <SkeletonBlock className={heroStyles.scoreCard} />
                <SkeletonBlock className={heroStyles.scoreCard} />
              </div>}
              <div className={[heroStyles.actions, "detailSkeletonHeroActions"].filter(Boolean).join(" ")}>
                <SkeletonBlock className={isLibrary ? [heroStyles.status, detailStyles.skeletonStatusAction].filter(Boolean).join(" ") : ["actionButton", detailStyles.catalogPrimaryAction, detailStyles.skeletonStatusAction].filter(Boolean).join(" ")} />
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

      <div className={[detailStyles.body, isLibrary ? detailStyles.libraryDetailBody : detailStyles.catalogDetailBody, "detailSkeletonBody"].filter(Boolean).join(" ")}>
        {isLibrary && <div className={detailStyles.primary}>
          <section data-records-section="" className={[detailStyles.recordsSection, "detailSection"].filter(Boolean).join(" ")}>
            <div className={detailStyles.sectionHeading}>
              <SkeletonBlock className={detailStyles.skeletonSectionTitle} />
              <div className={detailStyles.headingActions}>
                <SkeletonBlock className={detailStyles.skeletonHistoryAction} />
                <SkeletonBlock className={detailStyles.skeletonSquareAction} />
              </div>
            </div>
            <div className={[detailStyles.recordRail, detailStyles.skeletonRecordRail].filter(Boolean).join(" ")}>
              {Array.from({ length: 3 }, (_, index) => (
                <article className={[detailStyles.recordCard, detailStyles.skeletonRecordCard].filter(Boolean).join(" ")} key={index}>
                  <SkeletonBlock className={detailStyles.skeletonRecordTitle} />
                  <SkeletonBlock className={detailStyles.skeletonRecordText} />
                  <SkeletonBlock className={[detailStyles.skeletonRecordText, "isShort"].filter(Boolean).join(" ")} />
                </article>
              ))}
            </div>
          </section>
        </div>}
        <div className={detailStyles.aside}>
          <section className={[detailStyles.factsSection, "detailSection"].filter(Boolean).join(" ")}>
            <SkeletonBlock className={detailStyles.skeletonSectionTitle} />
            <dl className={[detailStyles.factList, detailStyles.skeletonFactList].filter(Boolean).join(" ")}>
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
    <div className={[structureStyles.block, "compactPosterRailSkeleton"].filter(Boolean).join(" ")}>
      <div className="dragRailGroup">
        <div className={["dragRailHeader", structureStyles.heading].filter(Boolean).join(" ")}>
          <div className="dragRailHeading"><h2>{title}</h2></div>
          <div
            aria-hidden="true"
            className={["dragRailHeaderActions", controls === "responsive" && detailStyles.relatedMediaSkeletonResponsiveControls].filter(Boolean).join(" ")}
          >
            <div className="dragRailControls">
              <SkeletonBlock className={detailStyles.relatedMediaSkeletonControl} />
              <SkeletonBlock className={detailStyles.relatedMediaSkeletonControl} />
            </div>
          </div>
        </div>
        <div className="dragRailFrame">
          <div className={["dragRail", detailStyles.relatedMediaRail, detailStyles.relatedMediaSkeletonRail].filter(Boolean).join(" ")}>
            {Array.from({ length: count }, (_, index) => (
              <div aria-hidden="true" data-related-media-card="" className={[detailStyles.relatedMediaCard, detailStyles.relatedMediaSkeletonCard].filter(Boolean).join(" ")} key={index}>
                <span className="relatedMediaSkeletonPoster skeletonBlock" />
                <strong><SkeletonBlock className={detailStyles.relatedMediaSkeletonTitle} /></strong>
                <em><SkeletonBlock className={detailStyles.relatedMediaSkeletonMeta} /></em>
              </div>
            ))}
          </div>
        </div>
      </div>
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
          <article className={[structureStyles.item, "structureSkeletonItem"].filter(Boolean).join(" ")} key={index}>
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
    <section aria-busy="true" className={[structureStyles.section, structureClass, "structureSkeleton", "skeletonRegion"].filter(Boolean).join(" ")}>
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
