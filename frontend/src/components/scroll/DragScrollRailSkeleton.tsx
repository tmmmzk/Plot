import type { ReactNode } from "react";
import scrollStyles from "./scroll.module.css";

export function DragScrollRailSkeleton({ actionsClassName, children, className, controls, heading, headingClassName, "data-poster-rail": posterRail }: {
  actionsClassName?: string;
  children: ReactNode;
  className?: string;
  controls?: ReactNode;
  heading: ReactNode;
  headingClassName?: string;
  "data-poster-rail"?: string;
}) {
  return <div className={scrollStyles.group}>
    <div className={[scrollStyles.header, headingClassName].filter(Boolean).join(" ")} data-drag-rail-heading="">
      <div className={scrollStyles.heading}>{heading}</div>
      {controls && <div aria-hidden="true" className={[scrollStyles.headerActions, actionsClassName].filter(Boolean).join(" ")}>
        <div className={scrollStyles.controls} data-drag-rail-controls="">{controls}</div>
      </div>}
    </div>
    <div className={scrollStyles.frame} data-drag-rail-frame="">
      <div className={[scrollStyles.rail, className].filter(Boolean).join(" ")} data-drag-rail="" data-poster-rail={posterRail}>{children}</div>
    </div>
  </div>;
}
