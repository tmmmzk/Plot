import type { HTMLAttributes } from "react";
import { cx } from "../../lib/cx";
import styles from "./skeleton.module.css";

type SkeletonElement = "div" | "small" | "span" | "strong";

export function SkeletonBlock({ as: Element = "span", className = "" }: { as?: SkeletonElement; className?: string }) {
  return <Element aria-hidden="true" className={cx(styles.block, className)} />;
}

/**
 * A line of text: as tall as a line of the text it stands for, drawn a little thinner. `as` gives it the tag of
 * that text, so the styles for that text set its size. Stacked lines need a grid or flex parent, where their
 * margins stay apart.
 */
export function SkeletonLine({ as, className = "" }: { as?: SkeletonElement; className?: string }) {
  return <SkeletonBlock as={as} className={cx(styles.line, className)} />;
}

type SkeletonRegionProps = HTMLAttributes<HTMLElement> & {
  /** What is being loaded, said to screen readers from beside the region: inside it, busy would hold the words back. */
  announce?: string;
  as?: "article" | "div" | "dl" | "section" | "ul";
  /** False for a region that also holds real content, such as a heading: the band would pass over it too. */
  sweep?: boolean;
};

/** The element that holds a set of skeleton blocks; it is marked busy unless told otherwise. */
export function SkeletonRegion({ announce, as: Element = "div", className = "", sweep = true, ...props }: SkeletonRegionProps) {
  return <>
    {announce && <LoadingAnnouncement>{announce}</LoadingAnnouncement>}
    <Element aria-busy="true" {...props} className={cx(styles.region, sweep && styles.sweep, className)} />
  </>;
}

export function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
}
