import { forwardRef } from "react";

import { cx } from "../../lib/cx";
import { LoadingAnnouncement, SkeletonBlock, SkeletonRegion } from "../ui/Skeleton";
import posterStyles from "./poster.module.css";

export const PosterShelfSkeleton = forwardRef<HTMLElement, {
  announce?: boolean;
  className?: string;
  compact?: boolean;
  count?: number;
  gridClassName?: string;
  layout?: "grid" | "rail";
  quickProgress?: boolean;
  seasonBadge?: boolean;
  showAction?: boolean;
  showStatusMetadata?: boolean;
  title?: string;
}>(function PosterShelfSkeleton({
  announce = true,
  className,
  compact = false,
  count = 8,
  gridClassName,
  layout = "grid",
  quickProgress = false,
  seasonBadge = false,
  showAction = false,
  showStatusMetadata = false,
  title
}, ref) {
  return (
    <SkeletonRegion aria-busy={announce || undefined} as="section" className={cx(posterStyles.shelf, className)} ref={ref}>
      {title && <h2>{title}</h2>}
      {announce && <LoadingAnnouncement>작품 목록을 불러오는 중입니다</LoadingAnnouncement>}
      <div className={cx(layout === "grid" ? posterStyles.grid : posterStyles.skeletonRail, compact && posterStyles.compact, gridClassName)}>
        {Array.from({ length: count }, (_, index) => (
          <PosterCardSkeleton inRail={layout === "rail"} key={index} quickProgress={quickProgress} seasonBadge={seasonBadge} showAction={showAction} showStatusMetadata={showStatusMetadata} />
        ))}
      </div>
    </SkeletonRegion>
  );
});

/** One loading card in the shape of a poster card, for a rail or grid that is not a whole poster shelf. */
export function PosterCardSkeleton({ inRail = false, quickProgress = false, seasonBadge = false, showAction = false, showStatusMetadata = false }: {
  inRail?: boolean;
  quickProgress?: boolean;
  seasonBadge?: boolean;
  showAction?: boolean;
  showStatusMetadata?: boolean;
}) {
  return (
    <div className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail, posterStyles.skeletonCard)}>
      <SkeletonBlock as="div" className={cx(posterStyles.artwork, posterStyles.skeletonArtwork)}>
        {showStatusMetadata && (
          <span className={posterStyles.statusMetadata}>
            <SkeletonBlock className={posterStyles.skeletonStatusIcon} />
            <SkeletonBlock className={posterStyles.skeletonDate} />
          </span>
        )}
      </SkeletonBlock>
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
  );
}
