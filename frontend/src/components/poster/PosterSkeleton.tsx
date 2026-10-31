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
  showAction?: boolean;
}>(function PosterShelfSkeleton({
  announce = true,
  className,
  compact = false,
  count = 8,
  gridClassName,
  layout = "grid",
  showAction = false
}, ref) {
  return (
    <SkeletonRegion aria-busy={announce || undefined} as="section" className={cx(posterStyles.shelf, className)} ref={ref}>
      {announce && <LoadingAnnouncement>작품 목록을 불러오는 중입니다</LoadingAnnouncement>}
      <div className={cx(layout === "grid" ? posterStyles.grid : posterStyles.skeletonRail, compact && posterStyles.compact, gridClassName)}>
        {Array.from({ length: count }, (_, index) => (
          <PosterCardSkeleton inRail={layout === "rail"} key={index} showAction={showAction} />
        ))}
      </div>
    </SkeletonRegion>
  );
});

/** One loading card in the shape of a poster card, for a rail or grid that is not a whole poster shelf. */
export function PosterCardSkeleton({ inRail = false, showAction = false }: {
  inRail?: boolean;
  showAction?: boolean;
}) {
  return (
    <div className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail, posterStyles.skeletonCard)}>
      <SkeletonBlock as="div" className={cx(posterStyles.artwork, posterStyles.skeletonArtwork)} />
      <div className={posterStyles.cardTitle}>
        <SkeletonBlock className={posterStyles.skeletonTitle} />
      </div>
      <div className={posterStyles.metaRow}><SkeletonBlock className={posterStyles.skeletonMeta} /></div>
      {showAction && <SkeletonBlock className={posterStyles.skeletonAction} />}
    </div>
  );
}
