import type { QueryClient } from "@tanstack/react-query";
import type { ItemChange, LibrarySummary, TrackingChange } from "../types/library";
import { queryKeys } from "./queryKeys";

/** Views built from a work's records; the work's own records and library rows come with each change. */
function invalidateRecordViews(client: QueryClient, mediaId?: number) {
  return Promise.all([
    queryKeys.library.events(mediaId),
    queryKeys.library.episodeWatches(mediaId),
    queryKeys.statsActivity,
    queryKeys.timeline,
    queryKeys.releaseEvents.all,
    queryKeys.lists.all,
    queryKeys.lists.detailRoot
  ].map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** Swap one work's rows of the library list, keeping where they were. */
function replaceLibraryRows(client: QueryClient, mediaId: number, rows: LibrarySummary[]) {
  // Without a loaded list there is nothing to swap rows into, so fetch it with them.
  if (!client.getQueryData(queryKeys.library.all)) {
    void client.invalidateQueries({ queryKey: queryKeys.library.all, exact: true });
    return;
  }
  client.setQueryData<LibrarySummary[]>(queryKeys.library.all, (current) => {
    if (!current) return current;
    const index = current.findIndex((entry) => entry.media_id === mediaId);
    const others = current.filter((entry) => entry.media_id !== mediaId);
    const position = index < 0 ? others.length : current.slice(0, index).filter((entry) => entry.media_id !== mediaId).length;
    return [...others.slice(0, position), ...rows, ...others.slice(position)];
  });
}

/** One work's library rows as the server now has them. */
export function applyLibraryRows(client: QueryClient, mediaId: number, rows: LibrarySummary[]) {
  replaceLibraryRows(client, mediaId, rows);
}

export function applyTrackingChange(client: QueryClient, change: TrackingChange) {
  client.setQueryData(queryKeys.library.trackings(change.media_id), change.trackings);
  replaceLibraryRows(client, change.media_id, change.library);
  return invalidateRecordViews(client, change.media_id);
}

export function applyItemChange(client: QueryClient, change: ItemChange) {
  client.setQueryData(queryKeys.library.item(change.item.id), change.item);
  replaceLibraryRows(client, change.item.id, change.library);
  // Lists, the timeline and the calendar show the work's poster and category.
  return Promise.all([queryKeys.lists.all, queryKeys.lists.detailRoot, queryKeys.timeline, queryKeys.releaseEvents.all]
    .map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** For changes whose response does not carry the records, such as episode watches; every work without an ID. */
export function invalidateTrackingQueries(client: QueryClient, mediaId?: number) {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) }),
    ...(mediaId === undefined ? [client.invalidateQueries({ queryKey: queryKeys.library.item() })] : []),
    client.invalidateQueries({ queryKey: queryKeys.library.all }),
    invalidateRecordViews(client, mediaId)
  ]);
}
