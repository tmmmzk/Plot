import { type PlainMessageKey, type Translate } from "../../i18n";
import { getPosterSummaryText } from "../../lib/librarySelectors";
import { getStatusLabel, workKey } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import { type BoardWork, latestLibraryRecords } from "./workShelfModel";

/** What a cell shows under its poster: nothing, the title, or the title over the record, as a library card has them. */
export const collageTitleOptions = ["none", "title", "record"] as const;
export type CollageTitles = typeof collageTitleOptions[number];
export const headingAlignOptions = ["left", "center", "right"] as const;
export type HeadingAlign = typeof headingAlignOptions[number];
/**
 * Sizes are in board units, where a poster is always `collagePosterWidth` wide; the board on screen and the image
 * are the same drawing at different scales.
 */
export type CollageSettings = {
  columns: number;
  rows: number;
  gap: number;
  padding: number;
  background: string;
  titles: CollageTitles;
  heading: string;
  headingAlign: HeadingAlign;
};

type Range = { min: number; max: number; step: number };
export const collageRanges = {
  grid: { min: 1, max: 10, step: 1 },
  gap: { min: 0, max: 40, step: 1 },
  padding: { min: 0, max: 80, step: 2 }
} satisfies Record<string, Range>;
export const collagePosterWidth = 100;
/** The backgrounds a board may take. */
export const collageBackgrounds: Array<{ label: PlainMessageKey; value: string }> = [
  { label: "tools.background.black", value: "#111111" },
  { label: "tools.background.charcoal", value: "#2b2b2b" },
  { label: "tools.background.navy", value: "#1c2a44" },
  { label: "tools.background.burgundy", value: "#4a1c24" },
  { label: "tools.background.forest", value: "#1f3326" },
  { label: "tools.background.sand", value: "#e9e1d3" },
  { label: "tools.background.ivory", value: "#f6f2e9" },
  { label: "tools.background.white", value: "#ffffff" }
];
const maxCollageCells = collageRanges.grid.max ** 2;
export const defaultCollageSettings: CollageSettings = {
  columns: 4, rows: 4, gap: 8, padding: 20, background: "#111111", titles: "none", heading: "", headingAlign: "left"
};

/**
 * A library work's record as its card sums it up, and the last score. The card shows only the progress of a work in
 * progress, as its shelf names the status; a board has no shelves, so the status leads that progress.
 */
export type CellRecord = { summary: string; score: number | null };

/**
 * Each library work's record by work, the most recently updated when a work has several. A cell looks its work up
 * here when it is drawn, so a work placed from a list shows the record too, and an edit shows at once.
 */
export function cellRecords(t: Translate, library: LibraryRecord[]) {
  const records = new Map<string, CellRecord>();
  for (const row of latestLibraryRecords(library)) {
    const key = workKey(row.item);
    const summary = [row.status === "in_progress" && row.progress.value > 0 && getStatusLabel(t, row.status), getPosterSummaryText(t, row, undefined, { includeScore: false })].filter(Boolean).join(" · ");
    records.set(key, { summary, score: row.last_score });
  }
  return records;
}

/** The largest grid's cells; those past the grid in use stay empty, as shrinking the grid takes their works off. */
export type CollageCells = Array<BoardWork | null>;
export const emptyCollageCells = (): CollageCells => Array.from({ length: maxCollageCells }, () => null);

/** Empties the cells past the first `visible`, which a smaller grid leaves off the board. */
export function trimCells(cells: CollageCells, visible: number) {
  return cells.some((cell, index) => index >= visible && cell) ? cells.map((cell, index) => index < visible ? cell : null) : cells;
}

/** Puts works into the empty cells of the grid in order, skipping ones already on the board. The rest are left out. */
export function fillCells(cells: CollageCells, visible: number, works: BoardWork[]) {
  const next = [...cells];
  const placed = new Set(cells.flatMap((cell) => cell ? [cell.key] : []));
  const queue = works.filter((work) => {
    if (placed.has(work.key)) return false;
    placed.add(work.key);
    return true;
  });
  let added = 0;
  for (let index = 0; index < visible && added < queue.length; index += 1) {
    if (!next[index]) next[index] = queue[added++];
  }
  return { cells: next, added, leftOver: queue.length - added };
}

/** Puts a work into a cell, replacing what was there and taking it from any other cell. */
export function placeWork(cells: CollageCells, index: number, work: BoardWork) {
  return cells.map((cell, cellIndex) => cellIndex === index ? work : cell?.key === work.key ? null : cell);
}

export function clearCell(cells: CollageCells, index: number) {
  return cells.map((cell, cellIndex) => cellIndex === index ? null : cell);
}

/** Takes a work off the board wherever it is. */
export function removeWork(cells: CollageCells, key: string) {
  return cells.map((cell) => cell?.key === key ? null : cell);
}

export function swapCells(cells: CollageCells, from: number, to: number) {
  const next = [...cells];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** A record's line: its summary, then a star and the score, as the library card writes it. */
export function recordText(record: CellRecord) {
  return { summary: record.summary, score: record.score === null ? "" : String(record.score) };
}
