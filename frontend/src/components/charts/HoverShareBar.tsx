import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { type TooltipPosition, tooltipPosition } from "../ui/tooltipPosition";
import { ChartTooltipCard } from "./ChartTooltipCard";
import styles from "./share-bar.module.css";

export type ChartShare = { key: string; label: string; value: number; color: string };

/**
 * One thin bar split into shares, each naming itself on hover with the charts' tooltip, fixed over its middle. The
 * bar answers the pointer a little above and below itself too, and between two shares the last one stays named, so
 * the tooltip holds still. It shows nothing to a screen reader: give the same values in text beside it. Empty shares
 * are left out.
 */
export function HoverShareBar({ data, format }: {
  data: ChartShare[];
  /** The value as the tooltip names it, with its share of the whole from 0 to 1, such as "3명 · 12%". */
  format: (value: number, share: number) => string;
}) {
  const shares = data.filter((share) => share.value > 0);
  const total = shares.reduce((sum, share) => sum + share.value, 0);
  const segmentRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const index = segmentRefs.current.findIndex((segment) => {
      const box = segment?.getBoundingClientRect();
      return !!box && event.clientX >= box.left && event.clientX <= box.right;
    });
    if (index !== -1) setActive(index);
  };

  // The tooltip is measured once drawn, then placed over the share as every tooltip is.
  useLayoutEffect(() => {
    const segment = active === null ? null : segmentRefs.current[active];
    const tooltip = tooltipRef.current;
    setPosition(segment && tooltip ? tooltipPosition(segment.getBoundingClientRect(), tooltip.getBoundingClientRect()) : null);
  }, [active]);

  // A scroll moves the bar away from where the tooltip stands, so it goes.
  useEffect(() => {
    if (active === null) return;
    const close = () => setActive(null);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", close, { capture: true });
  }, [active]);

  const share = active === null ? undefined : shares[active];
  return (
    <div aria-hidden="true" className={styles.shareBar} onPointerDown={pick} onPointerLeave={() => setActive(null)} onPointerMove={pick}>
      <div className={styles.track}>
        {shares.map((item, index) => (
          <span key={item.key} ref={(element) => { segmentRefs.current[index] = element; }} style={{ background: item.color, flexGrow: item.value }} />
        ))}
      </div>
      {share && createPortal(
        <div
          aria-hidden="true"
          className={styles.tooltip}
          ref={tooltipRef}
          style={position ? { left: position.left, top: position.top } : { visibility: "hidden" }}
        >
          <ChartTooltipCard label={share.label} value={format(share.value, share.value / total)} />
        </div>,
        document.body
      )}
    </div>
  );
}
