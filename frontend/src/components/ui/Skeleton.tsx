import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./skeleton.module.css";

export function SkeletonBlock({ as: Element = "span", children, className = "" }: { as?: "div" | "span"; children?: ReactNode; className?: string }) {
  return <Element aria-hidden="true" className={cx(styles.block, className)}>{children}</Element>;
}

/** A line of text: as tall as a line of the text around it, drawn a little thinner. Stacked lines need a grid or flex parent, where their margins stay apart. */
export function SkeletonLine({ className = "" }: { className?: string }) {
  return <SkeletonBlock className={cx(styles.line, className)} />;
}

type SkeletonRegionProps = HTMLAttributes<HTMLElement> & { as?: "div" | "dl" | "section" | "ul" };

/** The element that holds a set of skeleton blocks; it is marked busy unless told otherwise. */
export const SkeletonRegion = forwardRef<HTMLElement, SkeletonRegionProps>(function SkeletonRegion({ as: Element = "div", className = "", ...props }, ref) {
  // The tag varies, so the ref is typed for any of them.
  return <Element aria-busy="true" {...props} className={cx(styles.region, className)} ref={ref as never} />;
});

export function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
}
