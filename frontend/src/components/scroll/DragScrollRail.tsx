import { faChevronLeft, faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { IconButton } from "../ui";

type DragState = {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
};

export function DragScrollRail({
  actions,
  children,
  className,
  heading,
  headingClassName = "",
  itemCount,
  label
}: {
  actions?: ReactNode;
  children: ReactNode;
  className: string;
  heading?: ReactNode;
  headingClassName?: string;
  itemCount: number;
  label: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [dragging, setDragging] = useState(false);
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

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    if (event.pointerType !== "mouse" || event.button !== 0 || !rail || rail.scrollWidth <= rail.clientWidth) return;
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startScrollLeft: rail.scrollLeft };
    suppressClickRef.current = false;
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    const drag = dragRef.current;
    if (!rail || !drag || drag.pointerId !== event.pointerId) return;
    const distance = event.clientX - drag.startX;
    if (Math.abs(distance) > 4) {
      suppressClickRef.current = true;
      if (!rail.hasPointerCapture(event.pointerId)) rail.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    if (!suppressClickRef.current) return;
    rail.scrollLeft = drag.startScrollLeft - distance;
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    const drag = dragRef.current;
    if (!rail || !drag || drag.pointerId !== event.pointerId) return;
    if (rail.hasPointerCapture(event.pointerId)) rail.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <div className="dragRailGroup">
      {(heading || actions || scrollable) && (
        <div className={`dragRailHeader${headingClassName ? ` ${headingClassName}` : ""}`}>
          {heading && <div className="dragRailHeading">{heading}</div>}
          <div className="dragRailHeaderActions">
            {actions}
            {scrollable && (
              <div aria-label={`${label} 이동`} className="dragRailControls" role="group">
                <IconButton disabled={!edges.left} label={`${label} 이전`} onClick={() => moveByItem(-1)}><FontAwesomeIcon icon={faChevronLeft} /></IconButton>
                <IconButton disabled={!edges.right} label={`${label} 다음`} onClick={() => moveByItem(1)}><FontAwesomeIcon icon={faChevronRight} /></IconButton>
              </div>
            )}
          </div>
        </div>
      )}
      <div className={`dragRailFrame${edges.left ? " canScrollLeft" : ""}${edges.right ? " canScrollRight" : ""}`}>
        <div
          aria-label={label}
          className={`dragRail ${className}${dragging ? " dragging" : ""}`}
          onClickCapture={(event) => {
            if (!suppressClickRef.current) return;
            event.preventDefault();
            event.stopPropagation();
            suppressClickRef.current = false;
          }}
          onDragStartCapture={(event) => event.preventDefault()}
          onPointerCancel={endDrag}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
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
