import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./skeleton.module.css";

export function SkeletonBlock({ as: Element = "span", children, className = "" }: { as?: "div" | "span"; children?: ReactNode; className?: string }) {
  return <Element aria-hidden="true" className={cx(styles.block, className)}>{children}</Element>;
}

type SkeletonRegionProps = HTMLAttributes<HTMLElement> & { as?: "div" | "dl" | "section" | "ul" };

/** The element that holds a set of skeleton blocks; it is marked busy unless told otherwise. */
export function SkeletonRegion({ as: Element = "div", className = "", ...props }: SkeletonRegionProps) {
  return <Element aria-busy="true" {...props} className={cx(styles.region, className)} />;
}

export function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
}
