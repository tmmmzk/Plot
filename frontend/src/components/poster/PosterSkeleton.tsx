import { LoadingAnnouncement, SkeletonBlock } from "../ui/Skeleton";
import posterStyles from "./poster.module.css";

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
    <section aria-busy={announce || undefined} className={[posterStyles.shelf, "skeletonRegion"].filter(Boolean).join(" ")} data-poster-shelf="">
      {title && <h2>{title}</h2>}
      {announce && <LoadingAnnouncement>작품 목록을 불러오는 중입니다</LoadingAnnouncement>}
      <div data-poster-rail={layout === "rail" ? "" : undefined} className={["posterSkeletonCollection", layout === "grid" ? posterStyles.grid : posterStyles.rail, `is-${layout}`].join(" ")}>
        {Array.from({ length: count }, (_, index) => (
          <div className={[posterStyles.cardSlot, "posterSkeletonCard"].filter(Boolean).join(" ")} key={index} data-poster-card-slot="">
            <div className={[posterStyles.artwork, "posterSkeletonArtwork", "skeletonBlock"].filter(Boolean).join(" ")} data-poster-artwork="">
              {showStatusMetadata && (
                <span className={[posterStyles.statusMetadata, "posterSkeletonStatusMetadata"].filter(Boolean).join(" ")}>
                  <SkeletonBlock className="posterSkeletonStatusIcon" />
                  <SkeletonBlock className="posterSkeletonDate" />
                </span>
              )}
            </div>
            <div className={[posterStyles.cardTitle, "posterSkeletonTitleRow"].filter(Boolean).join(" ")}>
              <SkeletonBlock className="posterSkeletonTitle" />
              {seasonBadge && <SkeletonBlock className="posterSkeletonBadge" />}
            </div>
            {quickProgress ? (
              <div className={[posterStyles.metaRow, posterStyles.hasQuickProgress, "posterSkeletonQuickMeta"].filter(Boolean).join(" ")}>
                <SkeletonBlock className="posterSkeletonQuickButton" />
                <SkeletonBlock className="posterSkeletonMeta" />
                <SkeletonBlock className="posterSkeletonQuickButton" />
              </div>
            ) : (
              <div className={posterStyles.metaRow}><SkeletonBlock className="posterSkeletonMeta" /></div>
            )}
            {showAction && <SkeletonBlock className="posterSkeletonAction" />}
          </div>
        ))}
      </div>
    </section>
  );
}
