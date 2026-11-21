import { useT } from "../../i18n";
import { cx } from "../../lib/cx";
import { SkeletonBlock, SkeletonLine, SkeletonRegion } from "../ui/Skeleton";
import { PosterCardSlot, PosterMetaRow } from "./PosterLayout";
import posterStyles from "./poster.module.css";

/** A grid of loading cards that stands where a `PosterGridFrame` will. */
export function PosterGridSkeleton({ className, compact = false, count, showAction = false, slotClassName }: {
  className?: string;
  compact?: boolean;
  count: number;
  showAction?: boolean;
  slotClassName?: string;
}) {
  const t = useT();
  return (
    <SkeletonRegion announce={t("common.posterSkeleton.loading")} className={cx(posterStyles.grid, compact && posterStyles.compact, className)}>
      {Array.from({ length: count }, (_, index) => (
        <PosterCardSkeleton className={slotClassName} key={index} showAction={showAction} />
      ))}
    </SkeletonRegion>
  );
}

/** One loading card, in a poster card's own frame: its picture, title and summary line. */
export function PosterCardSkeleton({ className, inRail = false, showAction = false }: {
  className?: string;
  inRail?: boolean;
  showAction?: boolean;
}) {
  return (
    <PosterCardSlot aria-hidden="true" className={className} inRail={inRail}>
      <div className={cx(posterStyles.card, posterStyles.static)}>
        <SkeletonBlock as="div" className={posterStyles.artwork} />
        <div className={posterStyles.cardTitle}><SkeletonBlock className={posterStyles.skeletonTitle} /></div>
      </div>
      <PosterMetaRow>
        <div className={cx(posterStyles.summary, posterStyles.textOnly)}><SkeletonLine className={posterStyles.skeletonMeta} /></div>
      </PosterMetaRow>
      {showAction && <SkeletonBlock className={posterStyles.skeletonAction} />}
    </PosterCardSlot>
  );
}

/** The heading of a shelf whose name has not arrived. */
export function PosterHeadingSkeleton() {
  return <SkeletonBlock className={posterStyles.skeletonHeading} />;
}
