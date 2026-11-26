import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";

import { cx } from "../../lib/cx";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { PosterCard } from "./PosterCards";
import posterStyles from "./poster.module.css";

export type PosterGridGroup = { key: string; title?: string; items: LibraryRecord[] };

type CardOptions = {
  onOpenDetail: (entryId: number, entry: LibraryRecord) => void;
  preferences: UserPreferences;
  showDateMetadata: boolean;
  showPlaythrough: boolean;
  showStatusIcon: boolean;
  showStatusSummary: boolean;
  trackingNumbers?: Map<number, number>;
};

type Row = { kind: "heading"; key: string; title: string } | { kind: "cards"; key: string; items: LibraryRecord[]; last: boolean };

const headingEstimate = 48;
// How many rows short of the last one drawn the list asks for more.
const reachEndRows = 3;

/**
 * A poster grid, under a heading per group, that draws only the rows near the window's view, so a long library
 * costs the same to show as a short one. It looks the same as the plain grid: the column count is read from the
 * grid's own CSS, and each row is a grid of that many columns.
 */
export function VirtualPosterGrid({ groups, onReachEnd, ...card }: CardOptions & { groups: PosterGridGroup[]; onReachEnd?: () => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState({ count: 0, width: 0 });
  const [scrollMargin, setScrollMargin] = useState(0);
  const [cardRow, setCardRow] = useState<{ width: number; height: number } | null>(null);
  const countRef = useRef(0);
  // The card row at the top of the window when the column count changes, kept there once the rows are regrouped.
  const anchorRef = useRef<{ id: number; offset: number } | null>(null);

  // The probe is an empty grid as wide as the list, so the browser lays out its columns by the grid's CSS.
  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (!probe) return;
    const read = () => {
      const tracks = getComputedStyle(probe).gridTemplateColumns.split(" ").filter((track) => track.endsWith("px"));
      const count = Math.max(1, tracks.length);
      const width = parseFloat(tracks[0] ?? "") || probe.clientWidth;
      if (countRef.current && countRef.current !== count) anchorRef.current = topCardRow(listRef.current);
      countRef.current = count;
      setColumns((current) => current.count === count && current.width === width ? current : { count, width });
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(probe);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo(() => {
    const result: Row[] = [];
    if (!columns.count) return result;
    groups.forEach((group, groupIndex) => {
      if (group.title) result.push({ kind: "heading", key: `heading:${group.key}`, title: group.title });
      for (let start = 0; start < group.items.length; start += columns.count) {
        const items = group.items.slice(start, start + columns.count);
        const last = groupIndex === groups.length - 1 && start + columns.count >= group.items.length;
        result.push({ kind: "cards", key: `${columns.count}:${items[0].id}`, items, last });
      }
    });
    return result;
  }, [columns.count, groups]);

  // Where the list starts on the page, which moves when what sits above it changes.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) setScrollMargin(list.getBoundingClientRect().top + window.scrollY);
  }, [rows, columns.width]);

  // A row not drawn yet is guessed at the height of one drawn at this width: cards differ little in height.
  const cardRowEstimate = cardRow?.width === columns.width ? cardRow.height : columns.width * 1.5 + 96;
  const estimateSize = useCallback((index: number) => rows[index].kind === "heading" ? headingEstimate : cardRowEstimate, [cardRowEstimate, rows]);
  // The virtualizer lays every row out again when this function changes, and not when `estimateSize` does, so it
  // changes with the guess too and stays the same while scrolling.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getItemKey = useCallback((index: number) => rows[index].key, [cardRowEstimate, rows]);
  const virtualizer = useWindowVirtualizer({ count: rows.length, estimateSize, getItemKey, overscan: 2, scrollMargin });
  const virtualRows = virtualizer.getVirtualItems();

  // A list read page by page asks for more while its end is in view: the rows drawn come near the last, or there are no
  // cards to draw (not while cards wait to be laid out). It is looked at again whenever the rows or the request change,
  // so a page that adds nothing to draw, such as one whose cards went elsewhere, leads on to the next.
  const lastDrawn = virtualRows[virtualRows.length - 1]?.index ?? -1;
  const endInView = groups.every((group) => !group.items.length) || rows.length > 0 && lastDrawn >= rows.length - 1 - reachEndRows;
  useEffect(() => {
    if (endInView) onReachEnd?.();
  }, [endInView, onReachEnd, rows]);

  // Rows measured at another width are measured again, including those scrolled out of view.
  useLayoutEffect(() => virtualizer.measure(), [columns.width, virtualizer]);

  useLayoutEffect(() => {
    if (cardRow?.width === columns.width) return;
    const drawn = listRef.current?.querySelector<HTMLElement>("[data-card-row]:not([data-last])");
    if (drawn?.offsetHeight) setCardRow({ width: columns.width, height: drawn.offsetHeight });
  }, [cardRow, columns.width, virtualRows]);

  // Waits for the guess at the new width, since a new guess moves every row above.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const list = listRef.current;
    if (!anchor || !list || cardRow?.width !== columns.width) return;
    anchorRef.current = null;
    const index = rows.findIndex((row) => row.kind === "cards" && row.items.some((item) => item.id === anchor.id));
    const start = index < 0 ? undefined : virtualizer.getOffsetForIndex(index, "start")?.[0];
    if (start === undefined) return;
    const listTop = list.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: listTop + start - (virtualizer.options.scrollMargin ?? 0) - anchor.offset, behavior: "instant" });
  }, [cardRow, columns.width, rows, virtualizer]);

  return (
    <div className={posterStyles.virtualRows} ref={listRef} style={{ height: virtualizer.getTotalSize() }}>
      <div aria-hidden className={cx(posterStyles.grid, posterStyles.virtualProbe)} ref={probeRef} />
      {virtualRows.map((virtualRow) => {
        const row = rows[virtualRow.index];
        const style = { transform: `translateY(${virtualRow.start - scrollMargin}px)` };
        return row.kind === "heading"
          ? (
              <div className={cx(posterStyles.shelf, posterStyles.virtualRow, posterStyles.virtualHeading)} data-index={virtualRow.index} key={virtualRow.key} ref={virtualizer.measureElement} style={style}>
                <h2>{row.title}</h2>
              </div>
            )
          : (
              <div className={cx(posterStyles.grid, posterStyles.virtualRow, row.last && posterStyles.lastRow)} data-card-row="" data-first-id={row.items[0].id} data-index={virtualRow.index} data-last={row.last ? "" : undefined} key={virtualRow.key} ref={virtualizer.measureElement} style={style}>
                <PosterRowCards items={row.items} {...card} />
              </div>
            );
      })}
    </div>
  );
}

// The card row that starts nearest the window's top, and where it starts.
function topCardRow(list: HTMLElement | null) {
  let anchor: { id: number; offset: number } | null = null;
  for (const row of list?.querySelectorAll<HTMLElement>("[data-first-id]") ?? []) {
    const top = row.getBoundingClientRect().top;
    if (!anchor || Math.abs(top) < Math.abs(anchor.offset)) anchor = { id: Number(row.dataset.firstId), offset: top };
  }
  return anchor;
}

// Scrolling moves rows without changing them, so a row's cards are not drawn again.
const PosterRowCards = memo(function PosterRowCards({ items, onOpenDetail, trackingNumbers, ...options }: CardOptions & { items: LibraryRecord[] }) {
  return items.map((item) => (
    <PosterCard
      {...options}
      item={item}
      key={item.id}
      quickProgress={false}
      trackingNumber={trackingNumbers?.get(item.id)}
      onOpen={() => onOpenDetail(item.id, item)}
    />
  ));
});
