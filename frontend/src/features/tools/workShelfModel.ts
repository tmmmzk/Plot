import { type Translate } from "../../i18n";
import { getStatusLabel, mediaCategories, statusOrder, workKey } from "../../lib/mediaDefinitions";
import type { LibraryItem, LibraryRecord } from "../../types/library";
import type { MediaList, MediaListItem } from "../../types/lists";
import type { ShelfGroupFilter } from "../../api/library";

/** A work placed on a board: only its identity and the fields the image draws. */
export type BoardWork = { key: string; title: string; posterUrl: string };

export function boardWorkFromLibrary(item: LibraryItem | MediaListItem): BoardWork {
  return {
    key: workKey(item),
    title: item.title,
    posterUrl: item.images.poster.url
  };
}

export type ShelfGrouping = "status" | "type";
type ShelfGroup = { key: string; label: string; works: BoardWork[] };

/** Each work's most recently updated record, which its board caption shows. */
export function latestLibraryRecords(library: LibraryRecord[]) {
  const latest = new Map<string, LibraryRecord>();
  for (const row of library) {
    const key = workKey(row.item);
    const previous = latest.get(key);
    if (!previous || row.updated_at > previous.updated_at) latest.set(key, row);
  }
  return [...latest.values()];
}

function titleMatcher(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  return (item: { title: string; release_year?: number | null }) => !normalized || `${item.title} ${item.release_year ?? ""}`.toLocaleLowerCase().includes(normalized);
}

/** The library's groups by status or by type, in the order the library screens use; each reads its own works. */
export function libraryShelfGroups(t: Translate, grouping: ShelfGrouping): Array<{ key: string; label: string; filter: ShelfGroupFilter }> {
  return grouping === "status"
    ? statusOrder.map((status) => ({ key: status, label: getStatusLabel(t, status), filter: { status } }))
    : mediaCategories(t).map((type) => ({ key: type.value, label: type.label, filter: { category: type.value } }));
}

/** A list's works in the list's own order, as one group. */
export function listShelfGroup(list: Pick<MediaList, "id" | "title" | "items">, query: string): ShelfGroup {
  const matches = titleMatcher(query);
  return { key: `list:${list.id}`, label: list.title, works: list.items.filter(matches).map(boardWorkFromLibrary) };
}
