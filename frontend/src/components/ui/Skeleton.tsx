export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={["skeletonBlock", className].filter(Boolean).join(" ")} />;
}

export function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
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
