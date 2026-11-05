import { useT } from "../../i18n";
import { faChevronLeft, faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { type FocusEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { cx } from "../../lib/cx";
import { useOverArtwork } from "../artwork/overArtwork";
import { IconButton } from "../ui";
import { useDragScroll } from "./useDragScroll";
import scrollStyles from "./scroll.module.css";

export type DragScrollRailVariant = "default" | "poster";

export function DragScrollRail({
  actions,
  children,
  className,
  heading,
  headingClassName,
  hideEmpty = false,
  itemCount,
  label,
  reserveControlSpace = false,
  variant = "default"
}: {
  actions?: ReactNode;
  children: ReactNode;
  /** Lays out the items inside the rail; the rail's own size, padding, and scrolling stay with the rail. */
  className?: string;
  heading?: ReactNode;
  headingClassName?: string;
  /** Leaves out the rail itself while it holds no items, keeping only the heading. */
  hideEmpty?: boolean;
  itemCount: number;
  label: string;
  /** Keeps the heading as tall as the controls even when the rail does not scroll. */
  reserveControlSpace?: boolean;
  variant?: DragScrollRailVariant;
}) {
  const t = useT();
  const overArtwork = useOverArtwork();
  const railRef = useRef<HTMLDivElement>(null);
  const { dragging, dragProps } = useDragScroll<HTMLDivElement>();
  const [edges, setEdges] = useState({ left: false, right: false });
  const [scrollable, setScrollable] = useState(false);

  const updateEdges = () => {
    const rail = railRef.current;
    if (!rail) return;
    const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
    setScrollable(maxScroll > 2);
    const nextEdges = { left: rail.scrollLeft > 2, right: rail.scrollLeft < maxScroll - 2 };
    setEdges((current) => (
      current.left === nextEdges.left && current.right === nextEdges.right ? current : nextEdges
    ));
  };

  // A browser leaves a partly visible item where it is when it takes focus, and the edge fade can hide
  // what is left of it, so an item reached by keyboard is scrolled fully into view.
  const revealFocused = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target === event.currentTarget || !target.matches(":focus-visible")) return;
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const moveByItem = (direction: -1 | 1) => {
    const rail = railRef.current;
    if (!rail) return;
    const firstItem = rail.firstElementChild as HTMLElement | null;
    const styles = window.getComputedStyle(rail);
    const gap = Number.parseFloat(styles.columnGap || styles.gap) || 0;
    const distance = firstItem ? firstItem.getBoundingClientRect().width + gap : rail.clientWidth * 0.8;
    rail.scrollBy({ behavior: "smooth", left: direction * distance });
  };

  // The controls change the header height, so determine their initial visibility before paint.
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(rail);
    Array.from(rail.children).forEach((child) => observer.observe(child));
    updateEdges();
    return () => observer.disconnect();
  }, [itemCount]);

  return (
    <div className={scrollStyles.group}>
      {(heading || actions || scrollable) && (
        <div className={cx(scrollStyles.header, reserveControlSpace && scrollStyles.reserveControls, headingClassName)}>
          {heading && <div className={scrollStyles.heading}>{heading}</div>}
          <div className={scrollStyles.headerActions}>
            {actions}
            {scrollable && (
              <div aria-label={t("common.dragScrollRail.navigation", { label })} className={scrollStyles.controls} role="group">
                <IconButton disabled={!edges.left} label={t("common.dragScrollRail.previous", { label })} onClick={() => moveByItem(-1)}><FontAwesomeIcon icon={faChevronLeft} /></IconButton>
                <IconButton disabled={!edges.right} label={t("common.dragScrollRail.next", { label })} onClick={() => moveByItem(1)}><FontAwesomeIcon icon={faChevronRight} /></IconButton>
              </div>
            )}
          </div>
        </div>
      )}
      <div
        className={cx(
          scrollStyles.frame,
          variant === "poster" && scrollStyles.posterFrame,
          overArtwork && scrollStyles.overArtwork,
          hideEmpty && scrollStyles.hideEmpty,
          edges.left && scrollStyles.canScrollLeft,
          edges.right && scrollStyles.canScrollRight
        )}
      >
        <div
          {...dragProps}
          aria-label={label}
          className={cx(scrollStyles.rail, variant === "poster" && scrollStyles.posterRail, className, dragging && scrollStyles.dragging)}
          onFocus={revealFocused}
          onScroll={updateEdges}
          ref={railRef}
          role="region"
          tabIndex={0}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
