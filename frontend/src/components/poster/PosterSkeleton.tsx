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
      <div className={layout === "grid" ? posterStyles.grid : posterStyles.skeletonRail}>
        {Array.from({ length: count }, (_, index) => (
          <div className={cx(posterStyles.cardSlot, layout === "rail" && posterStyles.inRail, posterStyles.skeletonCard)} key={index} data-poster-card-slot="">
            <div className={cx(posterStyles.artwork, posterStyles.skeletonArtwork, "skeletonBlock")} data-poster-artwork="">
              {showStatusMetadata && (
                <span className={posterStyles.statusMetadata}>
                  <SkeletonBlock className={posterStyles.skeletonStatusIcon} />
                  <SkeletonBlock className={posterStyles.skeletonDate} />
                </span>
              )}
            </div>
            <div className={posterStyles.cardTitle}>
              <SkeletonBlock className={posterStyles.skeletonTitle} />
              {seasonBadge && <SkeletonBlock className={posterStyles.skeletonBadge} />}
            </div>
            {quickProgress ? (
              <div className={cx(posterStyles.metaRow, posterStyles.hasQuickProgress, posterStyles.skeletonQuickMeta)}>
                <SkeletonBlock className={posterStyles.skeletonQuickButton} />
                <SkeletonBlock className={posterStyles.skeletonMeta} />
                <SkeletonBlock className={posterStyles.skeletonQuickButton} />
              </div>
            ) : (
              <div className={posterStyles.metaRow}><SkeletonBlock className={posterStyles.skeletonMeta} /></div>
            )}
            {showAction && <SkeletonBlock className={posterStyles.skeletonAction} />}
          </div>
        ))}
      </div>
    </section>
  );
}
