import { type DragEvent, type MouseEvent, type PointerEvent, useRef, useState } from "react";

export function useDragScroll<T extends HTMLElement>() {
  const drag = useRef<{ pointerId: number; x: number; scrollLeft: number } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);

  const endDrag = (event: PointerEvent<T>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    const rail = event.currentTarget;
    if (rail.hasPointerCapture(event.pointerId)) rail.releasePointerCapture(event.pointerId);
    drag.current = null;
    setDragging(false);
  };

  return {
    dragging,
    dragProps: {
      onClickCapture: (event: MouseEvent<T>) => {
        if (!suppressClick.current || event.detail === 0) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      },
      onDragStartCapture: (event: DragEvent<T>) => event.preventDefault(),
      onPointerDown: (event: PointerEvent<T>) => {
        suppressClick.current = false;
        const rail = event.currentTarget;
        if (event.pointerType !== "mouse" || event.button !== 0 || rail.scrollWidth <= rail.clientWidth) return;
        rail.scrollTo({ left: rail.scrollLeft, behavior: "instant" });
        drag.current = { pointerId: event.pointerId, x: event.clientX, scrollLeft: rail.scrollLeft };
      },
      onPointerMove: (event: PointerEvent<T>) => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        const distance = event.clientX - start.x;
        if (!suppressClick.current && Math.abs(distance) <= 4) return;
        suppressClick.current = true;
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        event.currentTarget.scrollLeft = start.scrollLeft - distance;
      },
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
      onPointerLeave: (event: PointerEvent<T>) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) endDrag(event);
      }
    }
  };
}
