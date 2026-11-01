import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import { useOverArtwork } from "../artwork/overArtwork";
import { SkeletonRegion } from "../ui/Skeleton";
import type { DragScrollRailVariant } from "./DragScrollRail";
import scrollStyles from "./scroll.module.css";

/** A loading stand-in for `DragScrollRail`: the same heading and frame, holding still. */
export function DragScrollRailSkeleton({
  actionsClassName,
  children,
  className,
  controls,
  heading,
  headingClassName,
  locked = false,
  reserveControlSpace = false,
  variant = "default"
}: {
  actionsClassName?: string;
  children: ReactNode;
  className?: string;
  controls?: ReactNode;
  heading: ReactNode;
  headingClassName?: string;
  /** Stops the placeholder rail from scrolling and showing the drag cursor. */
  locked?: boolean;
  reserveControlSpace?: boolean;
  variant?: DragScrollRailVariant;
}) {
  const overArtwork = useOverArtwork();
  return <div className={scrollStyles.group}>
    <div className={cx(scrollStyles.header, reserveControlSpace && scrollStyles.reserveControls, headingClassName)}>
      <div className={scrollStyles.heading}>{heading}</div>
      {controls && <div aria-hidden="true" className={cx(scrollStyles.headerActions, actionsClassName)}>
        <div className={scrollStyles.controls}>{controls}</div>
      </div>}
    </div>
    <SkeletonRegion className={cx(scrollStyles.frame, variant === "poster" && scrollStyles.posterFrame, overArtwork && scrollStyles.overArtwork)}>
      <div className={cx(scrollStyles.rail, variant === "poster" && scrollStyles.posterRail, className, locked && scrollStyles.locked)}>{children}</div>
    </SkeletonRegion>
  </div>;
}
