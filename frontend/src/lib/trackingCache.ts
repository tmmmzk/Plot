import type { QueryClient } from "@tanstack/react-query";
import type { EpisodeWatch, EpisodeWatchChange, ItemChange, LibrarySummary, TrackingChange } from "../types/library";
import { sortEpisodeWatches } from "./librarySelectors";
import { queryKeys } from "./queryKeys";

/** Views built from a work's records; the work's own records and library rows come with each change. */
function invalidateRecordViews(client: QueryClient, mediaId?: number, { watches = true } = {}) {
  return Promise.all([
    queryKeys.library.events(mediaId),
    ...(watches ? [queryKeys.library.episodeWatches(mediaId)] : []),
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

/**
 * One work's library rows fetched again. A change saved while they were on the way has already put
 * newer rows in the list, so then the whole list is fetched again instead of putting back older rows.
 */
export async function refetchLibraryRows(client: QueryClient, mediaId: number, fetchRows: () => Promise<LibrarySummary[]>) {
  // Counted rather than timed, so two writes in the same millisecond still differ.
  const before = client.getQueryState(queryKeys.library.all)?.dataUpdateCount;
  const rows = await fetchRows().catch(() => null);
  if (rows && client.getQueryState(queryKeys.library.all)?.dataUpdateCount === before) {
    replaceLibraryRows(client, mediaId, rows);
    return;
  }
  await client.invalidateQueries({ queryKey: queryKeys.library.all, exact: true });
}

export function applyTrackingChange(client: QueryClient, change: TrackingChange) {
  client.setQueryData(queryKeys.library.trackings(change.media_id), change.trackings);
  replaceLibraryRows(client, change.media_id, change.library);
  return invalidateRecordViews(client, change.media_id);
}

/** A watch's season list takes the watch from the response instead of being fetched again. */
export function applyEpisodeWatchChange(client: QueryClient, change: EpisodeWatchChange, seasonNumber: number, removedWatchId?: number) {
  client.setQueryData(queryKeys.library.trackings(change.media_id), change.trackings);
  replaceLibraryRows(client, change.media_id, change.library);
  client.setQueryData<EpisodeWatch[]>(queryKeys.library.episodeWatches(change.media_id, seasonNumber), (current) => {
    if (!current) return current;
    const others = current.filter((watch) => watch.id !== (change.watch?.id ?? removedWatchId));
    return change.watch ? sortEpisodeWatches([change.watch, ...others]) : others;
  });
  return invalidateRecordViews(client, change.media_id, { watches: false });
}

export function applyItemChange(client: QueryClient, change: ItemChange) {
  client.setQueryData(queryKeys.library.item(change.item.id), change.item);
  replaceLibraryRows(client, change.item.id, change.library);
  // Lists, the timeline and the calendar show the work's poster and category.
  return Promise.all([queryKeys.lists.all, queryKeys.lists.detailRoot, queryKeys.timeline, queryKeys.releaseEvents.all]
    .map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** For changes whose response does not carry the records, such as an import or a reset; every work without an ID. */
export function invalidateTrackingQueries(client: QueryClient, mediaId?: number) {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) }),
    ...(mediaId === undefined ? [client.invalidateQueries({ queryKey: queryKeys.library.item() })] : []),
    client.invalidateQueries({ queryKey: queryKeys.library.all }),
    invalidateRecordViews(client, mediaId)
  ]);
}
