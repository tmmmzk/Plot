import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";

type DragState = {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
};

export function DragScrollRail({
  children,
  className,
  itemCount,
  label
}: {
  children: ReactNode;
  className: string;
  itemCount: number;
  label: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [dragging, setDragging] = useState(false);

  const updateEdges = () => {
    const rail = railRef.current;
    if (!rail) {
      return;
    }
    const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
    setEdges({
      left: rail.scrollLeft > 2,
      right: rail.scrollLeft < maxScroll - 2
    });
  };

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) {
      return;
    }
    const observer = new ResizeObserver(updateEdges);
    observer.observe(rail);
    Array.from(rail.children).forEach((child) => observer.observe(child));
    updateEdges();
    return () => observer.disconnect();
  }, [itemCount]);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0) {
      return;
    }
    const rail = railRef.current;
    if (!rail || rail.scrollWidth <= rail.clientWidth) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: rail.scrollLeft
    };
    suppressClickRef.current = false;
    rail.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    const drag = dragRef.current;
    if (!rail || !drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const distance = event.clientX - drag.startX;
    if (Math.abs(distance) > 4) {
      suppressClickRef.current = true;
    }
    rail.scrollLeft = drag.startScrollLeft - distance;
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    const drag = dragRef.current;
    if (!rail || !drag || drag.pointerId !== event.pointerId) {
      return;
    }
    if (rail.hasPointerCapture(event.pointerId)) {
      rail.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <div className={`dragRailFrame${edges.left ? " canScrollLeft" : ""}${edges.right ? " canScrollRight" : ""}`}>
      <div
        aria-label={label}
        className={`dragRail ${className}${dragging ? " dragging" : ""}`}
        onClickCapture={(event) => {
          if (suppressClickRef.current) {
            event.preventDefault();
            event.stopPropagation();
            suppressClickRef.current = false;
          }
        }}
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
  );
}
