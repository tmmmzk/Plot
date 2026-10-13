import { LoadingAnnouncement, SkeletonBlock } from "../../components/ui/Skeleton";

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
    <dl aria-busy="true" aria-label="작품 정보 로딩 중" className="factList detailSkeletonFactList skeletonRegion">
      <FactSkeletonRows rows={rows} />
    </dl>
  );
}

export function DetailSkeleton({ variant = "library" }: { variant?: "library" | "catalog" }) {
  const isLibrary = variant === "library";
  return (
    <section aria-busy="true" className={`detailScreen detailSkeleton skeletonRegion${isLibrary ? "" : " catalogDetailScreen"}`}>
      <LoadingAnnouncement>상세 정보를 불러오는 중입니다</LoadingAnnouncement>
      <header className="detailHero hasBackdrop detailSkeletonHero">
        <div aria-hidden="true" className="heroMedia"><SkeletonBlock className="detailSkeletonBackdrop" /></div>
        <div className="heroContent">
          <SkeletonBlock className="heroPoster" />
          <div className="heroCopy">
            <div className="heroHeading detailSkeletonHeadingCopy">
              <SkeletonBlock className="detailSkeletonTitle" />
              <SkeletonBlock className="detailSkeletonOriginalTitle" />
            </div>
            <div className="genreList detailSkeletonGenres">
              {Array.from({ length: 4 }, (_, index) => <SkeletonBlock className="detailSkeletonGenre" key={index} />)}
            </div>
            <div className="synopsisPreview detailSkeletonSynopsis">
              <SkeletonBlock />
              <SkeletonBlock />
              <SkeletonBlock className="isShort" />
            </div>
            <SkeletonBlock className="readMoreButton detailSkeletonReadMore" />
            <div className="heroFooter">
              {isLibrary && <div className="heroScores detailSkeletonScores">
                <SkeletonBlock className="heroScoreCard" />
                <SkeletonBlock className="heroScoreCard" />
              </div>}
              <div className="heroActions detailSkeletonHeroActions">
                <SkeletonBlock className={isLibrary ? "heroStatus detailSkeletonStatusAction" : "actionButton catalogPrimaryAction detailSkeletonStatusAction"} />
                <SkeletonBlock className="detailSkeletonIconAction" />
                {isLibrary && <>
                  <SkeletonBlock className="detailSkeletonIconAction" />
                  <SkeletonBlock className="detailSkeletonIconAction" />
                </>}
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className={`detailBody ${isLibrary ? "libraryDetailBody" : "catalogDetailBody"} detailSkeletonBody`}>
        {isLibrary && <div className="detailPrimary">
          <section data-records-section="" className="recordsSection detailSection">
            <div className="detailSectionHeading">
              <SkeletonBlock className="detailSkeletonSectionTitle" />
              <div className="detailHeadingActions">
                <SkeletonBlock className="detailSkeletonHistoryAction" />
                <SkeletonBlock className="detailSkeletonSquareAction" />
              </div>
            </div>
            <div className="recordRail detailSkeletonRecordRail">
              {Array.from({ length: 3 }, (_, index) => (
                <article className="recordCard detailSkeletonRecordCard" key={index}>
                  <SkeletonBlock className="detailSkeletonRecordTitle" />
                  <SkeletonBlock className="detailSkeletonRecordText" />
                  <SkeletonBlock className="detailSkeletonRecordText isShort" />
                </article>
              ))}
            </div>
          </section>
        </div>}
        <div className="detailAside">
          <section className="factsSection detailSection">
            <SkeletonBlock className="detailSkeletonSectionTitle" />
            <dl className="factList detailSkeletonFactList">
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
    <div className="structureBlock compactPosterRailSkeleton">
      <div className="dragRailGroup">
        <div className="dragRailHeader structureHeading">
          <div className="dragRailHeading"><h2>{title}</h2></div>
          <div
            aria-hidden="true"
            className={`dragRailHeaderActions${controls === "responsive" ? " relatedMediaSkeletonResponsiveControls" : ""}`}
          >
            <div className="dragRailControls">
              <SkeletonBlock className="relatedMediaSkeletonControl" />
              <SkeletonBlock className="relatedMediaSkeletonControl" />
            </div>
          </div>
        </div>
        <div className="dragRailFrame">
          <div className="dragRail relatedMediaRail relatedMediaSkeletonRail">
            {Array.from({ length: count }, (_, index) => (
              <div aria-hidden="true" data-related-media-card="" className="relatedMediaCard relatedMediaSkeletonCard" key={index}>
                <span className="relatedMediaSkeletonPoster skeletonBlock" />
                <strong><SkeletonBlock className="relatedMediaSkeletonTitle" /></strong>
                <em><SkeletonBlock className="relatedMediaSkeletonMeta" /></em>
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
    <div className="structureBlock">
      <div data-structure-heading="" className="structureHeading">
        <h2>{heading}</h2>
        {kind === "episodes" && <SkeletonBlock className="structureSkeletonSelect" />}
      </div>
      <div className="structureItemList">
        {Array.from({ length: rows }, (_, index) => (
          <article className="structureItem structureSkeletonItem" key={index}>
            <SkeletonBlock className="structureSkeletonMedia" />
            <SkeletonBlock className="structureSkeletonNumber" />
            <div className="structureSkeletonCopy">
              <SkeletonBlock className="structureSkeletonTitle" />
              <SkeletonBlock className="structureSkeletonMeta" />
              <SkeletonBlock className="structureSkeletonDescription" />
            </div>
            <div className="structureItemActions">
              {Array.from({ length: kind === "episodes" ? 2 : 1 }, (_, actionIndex) => (
                <SkeletonBlock className="structureSkeletonAction" key={actionIndex} />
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
    : mediaType === "book" ? "structure-editions" : "structure-series";

  return (
    <section aria-busy="true" className={`detailStructureSection ${structureClass} structureSkeleton skeletonRegion`}>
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
