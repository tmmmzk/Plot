import { type ReactNode, useEffect, useRef, useState } from "react";

/** Vertical scroll area that fades its top and bottom edges while more content lies beyond them. */
export function FadeScroll({ children, className = "", contentKey, frameClassName = "", label }: {
  children: ReactNode;
  className?: string;
  /** Changes when children are added or removed so their sizes are observed again. */
  contentKey: unknown;
  frameClassName?: string;
  /** Names the region and makes it keyboard-scrollable; omit when the content has its own focus targets. */
  label?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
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
    <div className={["fadeScrollFrame", frameClassName].filter(Boolean).join(" ")}>
      <div
        aria-label={label}
        className={["fadeScroll", className].filter(Boolean).join(" ")}
        onScroll={updateEdges}
        ref={scrollRef}
        role={label ? "region" : undefined}
        tabIndex={label ? 0 : undefined}
      >
        {children}
      </div>
      <span aria-hidden="true" className="fadeScrollEdge isTop" style={{ opacity: edges.up ? 1 : 0 }} />
      <span aria-hidden="true" className="fadeScrollEdge isBottom" style={{ opacity: edges.down ? 1 : 0 }} />
    </div>
  );
}
