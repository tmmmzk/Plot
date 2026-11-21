import { type Translate } from "../../i18n";
import { getStatusLabel, mediaCategories, statusOrder, workKey } from "../../lib/mediaDefinitions";
import type { LibraryItem, LibraryRecord } from "../../types/library";
import type { MediaList, MediaListItem } from "../../types/lists";

/** A work placed on a board: only its identity and the fields the image draws. */
export type BoardWork = { key: string; title: string; posterUrl: string };

function boardWorkFromLibrary(item: LibraryItem | MediaListItem): BoardWork {
  return {
    key: workKey(item),
    title: item.title,
    posterUrl: item.images.poster.url
  };
}

export type ShelfSort = "score" | "recent";
export type ShelfGrouping = "status" | "type";
type ShelfGroup = { key: string; label: string; works: BoardWork[] };

/** Use the same current record for a work's shelf group, sorting, and board caption. */
export function latestLibraryRecords(library: LibraryRecord[]) {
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
export function libraryShelfGroups(t: Translate, library: LibraryRecord[], grouping: ShelfGrouping, sort: ShelfSort, query: string): ShelfGroup[] {
  const matches = titleMatcher(query);
  const rows = sortLibrary(latestLibraryRecords(library), sort).filter((row) => matches(row.item));
  const groups = grouping === "status"
    ? statusOrder.map((status) => ({ key: status, label: getStatusLabel(t, status), rows: rows.filter((row) => row.status === status) }))
    : mediaCategories(t).map((type) => ({ key: type.value, label: type.label, rows: rows.filter((row) => row.item.classification.effective === type.value) }));
  return groups.filter((group) => group.rows.length).map(({ key, label, rows: groupRows }) => ({ key, label, works: groupRows.map((row) => boardWorkFromLibrary(row.item)) }));
}

/** A list's works in the list's own order, as one group. */
export function listShelfGroup(list: Pick<MediaList, "id" | "title" | "items">, query: string): ShelfGroup {
  const matches = titleMatcher(query);
  return { key: `list:${list.id}`, label: list.title, works: list.items.filter(matches).map(boardWorkFromLibrary) };
}
