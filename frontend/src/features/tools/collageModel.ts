import { getPosterSummaryText } from "../../lib/librarySelectors";
import { getStatusLabel, mediaTypes, statusOrder, workKey } from "../../lib/mediaDefinitions";
import type { LibraryItem, LibraryRecord } from "../../types/library";
import type { MediaList, MediaListItem } from "../../types/lists";

/** A work placed on a board: only its identity and the fields the image draws. */
export type BoardWork = { key: string; title: string; posterUrl: string };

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
export function cellRecords(library: LibraryRecord[]) {
  const records = new Map<string, CellRecord>();
  for (const row of latestLibraryRecords(library)) {
    const key = workKey(row.item);
    const summary = [row.status === "in_progress" && row.progress.value > 0 && getStatusLabel(row.status), getPosterSummaryText(row, undefined, { includeScore: false })].filter(Boolean).join(" · ");
    records.set(key, { summary, score: row.last_score });
  }
  return records;
}

/**
 * A board always holds the largest grid's cells, so shrinking it hides works instead of losing them. Only the cells
 * in view count as on the board; a hidden one is kept only for growing it back.
 */
export type CollageCells = Array<BoardWork | null>;
export const emptyCollageCells = (): CollageCells => Array.from({ length: maxCollageCells }, () => null);

export function boardWorkFromLibrary(item: LibraryItem | MediaListItem): BoardWork {
  return {
    key: workKey(item),
    title: item.title,
    posterUrl: item.images.poster.url
  };
}

/**
 * Puts works into the empty visible cells in order, skipping ones already in view; a work kept in a hidden cell
 * moves into view. The rest are left out.
 */
export function fillCells(cells: CollageCells, visible: number, works: BoardWork[]) {
  const next = [...cells];
  const placed = new Set(cells.slice(0, visible).flatMap((cell) => cell ? [cell.key] : []));
  const queue = works.filter((work) => {
    if (placed.has(work.key)) return false;
    placed.add(work.key);
    return true;
  });
  let added = 0;
  for (let index = 0; index < visible && added < queue.length; index += 1) {
    if (!next[index]) next[index] = queue[added++];
  }
  const moved = new Set(queue.slice(0, added).map((work) => work.key));
  for (let index = visible; index < next.length; index += 1) {
    if (next[index] && moved.has(next[index]!.key)) next[index] = null;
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

export type ShelfSort = "score" | "recent";
export type ShelfGrouping = "status" | "type";
export type ShelfGroup = { key: string; label: string; works: BoardWork[] };

/** Use the same current record for a work's shelf group, sorting, and board caption. */
function latestLibraryRecords(library: LibraryRecord[]) {
  const latest = new Map<string, LibraryRecord>();
  for (const row of library) {
    const key = workKey(row.item);
    const previous = latest.get(key);
    if (!previous || row.updated_at > previous.updated_at) latest.set(key, row);
  }
  return [...latest.values()];
}

function sortLibrary(library: LibraryRecord[], sort: ShelfSort) {
  const score = (row: LibraryRecord) => row.score ?? row.last_score;
  return [...library].sort((a, b) => sort === "score"
    ? (score(b) ?? -1) - (score(a) ?? -1) || b.updated_at.localeCompare(a.updated_at)
    : b.updated_at.localeCompare(a.updated_at));
}

function titleMatcher(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  return (item: { title: string; release_year?: number | null }) => !normalized || `${item.title} ${item.release_year ?? ""}`.toLocaleLowerCase().includes(normalized);
}

/** The library split by status or by type, in the order the library screens use, leaving out empty groups. */
export function libraryShelfGroups(library: LibraryRecord[], grouping: ShelfGrouping, sort: ShelfSort, query: string): ShelfGroup[] {
  const matches = titleMatcher(query);
  const rows = sortLibrary(latestLibraryRecords(library), sort).filter((row) => matches(row.item));
  const groups = grouping === "status"
    ? statusOrder.map((status) => ({ key: status, label: getStatusLabel(status), rows: rows.filter((row) => row.status === status) }))
    : mediaTypes.map((type) => ({ key: type.value, label: type.label, rows: rows.filter((row) => row.item.classification.effective === type.value) }));
  return groups.filter((group) => group.rows.length).map(({ key, label, rows: groupRows }) => ({ key, label, works: groupRows.map((row) => boardWorkFromLibrary(row.item)) }));
}

/** A list's works in the list's own order, as one group. */
export function listShelfGroup(list: Pick<MediaList, "id" | "title" | "items">, query: string): ShelfGroup {
  const matches = titleMatcher(query);
  return { key: `list:${list.id}`, label: list.title, works: list.items.filter(matches).map(boardWorkFromLibrary) };
}
