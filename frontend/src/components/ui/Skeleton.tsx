function SkeletonBlock({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={["skeletonBlock", className].filter(Boolean).join(" ")} />;
}

function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
}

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

export function PosterShelfSkeleton({
  announce = true,
  count = 8,
  layout = "grid",
  quickProgress = false,
  seasonBadge = false,
  showAction = false,
  showStatusMetadata = false,
  title
}: {
  announce?: boolean;
  count?: number;
  layout?: "grid" | "rail";
  quickProgress?: boolean;
  seasonBadge?: boolean;
  showAction?: boolean;
  showStatusMetadata?: boolean;
  title?: string;
}) {
  return (
    <section aria-busy={announce || undefined} className="posterShelf skeletonRegion">
      {title && <h2>{title}</h2>}
      {announce && <LoadingAnnouncement>작품 목록을 불러오는 중입니다</LoadingAnnouncement>}
      <div className={`posterSkeletonCollection ${layout === "grid" ? "posterGrid" : "posterRail"} is-${layout}`}>
        {Array.from({ length: count }, (_, index) => (
          <div className="posterCardSlot posterSkeletonCard" key={index}>
            <div className="posterArtwork posterSkeletonArtwork skeletonBlock">
              {showStatusMetadata && (
                <span className="posterStatusMetadata posterSkeletonStatusMetadata">
                  <SkeletonBlock className="posterSkeletonStatusIcon" />
                  <SkeletonBlock className="posterSkeletonDate" />
                </span>
              )}
            </div>
            <div className="posterCardTitle posterSkeletonTitleRow">
              <SkeletonBlock className="posterSkeletonTitle" />
              {seasonBadge && <SkeletonBlock className="posterSkeletonBadge" />}
            </div>
            {quickProgress ? (
              <div className="posterMetaRow hasQuickProgress posterSkeletonQuickMeta">
                <SkeletonBlock className="posterSkeletonQuickButton" />
                <SkeletonBlock className="posterSkeletonMeta" />
                <SkeletonBlock className="posterSkeletonQuickButton" />
              </div>
            ) : (
              <div className="posterMetaRow"><SkeletonBlock className="posterSkeletonMeta" /></div>
            )}
            {showAction && <SkeletonBlock className="posterSkeletonAction" />}
          </div>
        ))}
      </div>
    </section>
  );
}

export function SearchResultCardSkeleton({
  layout = "grid",
  showAction = true,
  titleLines = 1
}: {
  layout?: "grid" | "rail";
  showAction?: boolean;
  titleLines?: 1 | 2;
}) {
  return (
    <div className={`searchCard searchSkeletonCard${layout === "rail" ? " is-rail" : ""}`}>
      <SkeletonBlock className="searchPoster searchSkeletonPoster" />
      <div className={`searchSkeletonTitleGroup${titleLines === 2 ? " is-multiline" : ""}`}>
        <SkeletonBlock className="searchSkeletonTitle" />
        {titleLines === 2 && <SkeletonBlock className="searchSkeletonTitle searchSkeletonTitleSecondary" />}
      </div>
      <div className="searchSkeletonMetaGroup">
        <SkeletonBlock className="searchSkeletonMeta" />
        <SkeletonBlock className="searchSkeletonMeta searchSkeletonMetaSecondary" />
      </div>
      {showAction && <SkeletonBlock className="searchSkeletonAction" />}
    </div>
  );
}

export function SearchResultsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div aria-busy="true" className="searchGrid searchSkeletonGrid skeletonRegion">
      <LoadingAnnouncement>검색 결과를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <SearchResultCardSkeleton key={index} />
      ))}
    </div>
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
          <section className="recordsSection detailSection">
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
              <div aria-hidden="true" className="relatedMediaCard relatedMediaSkeletonCard" key={index}>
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
      <div className="structureHeading">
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

export function ManagedUsersSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul aria-busy="true" className="managedUserList managedUsersSkeleton skeletonRegion">
      <LoadingAnnouncement>사용자 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <li className="managedUserRow" key={index}>
          <SkeletonBlock className="managedUserAvatar" />
          <div className="managedUserIdentity">
            <div className="managedUserNameLine">
              <SkeletonBlock className="managedUserSkeletonName" />
              <SkeletonBlock className="managedUserSkeletonBadge" />
            </div>
            <SkeletonBlock className="managedUserSkeletonEmail" />
            <SkeletonBlock className="managedUserSkeletonLogin" />
          </div>
          <SkeletonBlock className="managedUserSkeletonAction" />
        </li>
      ))}
    </ul>
  );
}

export function ProvidersSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-busy="true" className="providerList providersSkeleton skeletonRegion">
      <LoadingAnnouncement>제공자 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <article className="providerRow" key={index}>
          <header>
            <div className="providerIdentity">
              <SkeletonBlock className="providerSkeletonName" />
              <SkeletonBlock className="providerSkeletonMeta" />
            </div>
            <div className="providerHeaderActions">
              <SkeletonBlock className="providerSkeletonManage" />
              <SkeletonBlock className="providerSkeletonSwitch" />
            </div>
          </header>
        </article>
      ))}
    </div>
  );
}

export function SecuritySummarySkeleton() {
  return (
    <div aria-busy="true" className="securitySummarySkeleton skeletonRegion">
      <LoadingAnnouncement>보안 설정을 불러오는 중입니다</LoadingAnnouncement>
      <SkeletonBlock className="securitySkeletonText" />
      <div className="securitySectionActions"><SkeletonBlock className="securitySkeletonButton" /></div>
    </div>
  );
}

export function PasskeyListSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div aria-busy="true" className="passkeyList passkeyListSkeleton skeletonRegion">
      <LoadingAnnouncement>패스키 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <div className="passkeyRow" key={index}>
          <div>
            <SkeletonBlock className="passkeySkeletonName" />
            <SkeletonBlock className="passkeySkeletonMeta" />
          </div>
          <SkeletonBlock className="passkeySkeletonAction" />
        </div>
      ))}
    </div>
  );
}

export function AuthPostersSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div aria-busy="true" className="authPosterSelectedGrid authPostersSkeleton skeletonRegion">
      <LoadingAnnouncement>로그인 포스터를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className="authPosterSelectedItem" key={index} />)}
    </div>
  );
}

export function AuthPosterPickerSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div aria-busy="true" className="authPosterPickerGrid authPosterPickerSkeleton skeletonRegion">
      <LoadingAnnouncement>인기 포스터를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <div className="authPosterPreview" key={index}>
          <SkeletonBlock className="authPosterPickerSkeletonArtwork" />
          <span className="authPosterPreviewCopy">
            <SkeletonBlock className="authPosterPickerSkeletonTitle" />
            <SkeletonBlock className="authPosterPickerSkeletonMeta" />
          </span>
        </div>
      ))}
    </div>
  );
}
