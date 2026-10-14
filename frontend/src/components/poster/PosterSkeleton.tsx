import { cx } from "../../lib/cx";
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
    <section aria-busy={announce || undefined} className={cx(posterStyles.shelf, "skeletonRegion")} data-poster-shelf="">
      {title && <h2>{title}</h2>}
      {announce && <LoadingAnnouncement>작품 목록을 불러오는 중입니다</LoadingAnnouncement>}
      <div className={cx("posterSkeletonCollection", layout === "grid" ? posterStyles.grid : posterStyles.skeletonRail, `is-${layout}`)}>
        {Array.from({ length: count }, (_, index) => (
          <div className={cx(posterStyles.cardSlot, layout === "rail" && posterStyles.inRail, "posterSkeletonCard")} key={index} data-poster-card-slot="">
            <div className={cx(posterStyles.artwork, "posterSkeletonArtwork", "skeletonBlock")} data-poster-artwork="">
              {showStatusMetadata && (
                <span className={cx(posterStyles.statusMetadata, "posterSkeletonStatusMetadata")}>
                  <SkeletonBlock className="posterSkeletonStatusIcon" />
                  <SkeletonBlock className="posterSkeletonDate" />
                </span>
              )}
            </div>
            <div className={cx(posterStyles.cardTitle, "posterSkeletonTitleRow")}>
              <SkeletonBlock className="posterSkeletonTitle" />
              {seasonBadge && <SkeletonBlock className="posterSkeletonBadge" />}
            </div>
            {quickProgress ? (
              <div className={cx(posterStyles.metaRow, posterStyles.hasQuickProgress, "posterSkeletonQuickMeta")}>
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
