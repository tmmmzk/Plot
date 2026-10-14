import { type MutableRefObject, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import scrollStyles from "./scroll.module.css";

/** Vertical scroll area that fades its top and bottom edges while more content lies beyond them. */
export function FadeScroll({ children, className = "", contentKey, frameClassName = "", label, scrollRef: givenRef }: {
  children: ReactNode;
  className?: string;
  /** Changes when children are added or removed so their sizes are observed again. */
  contentKey: unknown;
  frameClassName?: string;
  /** Names the region and makes it keyboard-scrollable; omit when the content has its own focus targets. */
  label?: string;
  /** Receives the scrolling element, for callers that scroll it themselves. */
  scrollRef?: MutableRefObject<HTMLDivElement | null>;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const attachScroll = useCallback((element: HTMLDivElement | null) => {
    scrollRef.current = element;
    if (givenRef) givenRef.current = element;
  }, [givenRef]);
  const [edges, setEdges] = useState({ up: false, down: false });

  const updateEdges = () => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const maxScroll = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    const up = scroll.scrollTop > 2;
    const down = scroll.scrollTop < maxScroll - 2;
    setEdges((current) => current.up === up && current.down === down ? current : { up, down });
  };

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(scroll);
    Array.from(scroll.children).forEach((child) => observer.observe(child));
    updateEdges();
    return () => observer.disconnect();
  }, [contentKey]);

  return (
    <div className={[scrollStyles.fadeFrame, frameClassName].filter(Boolean).join(" ")}>
      <div
        aria-label={label}
        className={[scrollStyles.fadeScroll, className].filter(Boolean).join(" ")}
        onScroll={updateEdges}
        ref={attachScroll}
        role={label ? "region" : undefined}
        tabIndex={label ? 0 : undefined}
      >
        {children}
      </div>
      <span aria-hidden="true" className={[scrollStyles.fadeEdge, scrollStyles.isTop].filter(Boolean).join(" ")} style={{ opacity: edges.up ? 1 : 0 }} />
      <span aria-hidden="true" className={[scrollStyles.fadeEdge, scrollStyles.isBottom].filter(Boolean).join(" ")} style={{ opacity: edges.down ? 1 : 0 }} />
    </div>
  );
}
