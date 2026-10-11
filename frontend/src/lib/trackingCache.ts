import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { EpisodeWatchChange, ItemChange, LibraryRecord, TrackingChange } from "../types/library";
import { queryKeys } from "./queryKeys";

/** Views built from a work's records; the work's own records and library rows come with each change. */
function invalidateRecordViews(client: QueryClient, mediaId?: number, { watches = true } = {}) {
  return Promise.all([
    queryKeys.library.events(mediaId),
    ...(watches ? [queryKeys.library.episodeWatches(mediaId)] : []),
    queryKeys.stats.all,
    queryKeys.timeline,
    queryKeys.releaseEvents.all,
    queryKeys.lists.all,
    queryKeys.lists.detailRoot
  ].map((queryKey) => client.invalidateQueries({ queryKey })));
}

/**
 * Put what a change answered into one cached query. A fetch already on its way left before the change and
 * would put back older data, so it is cancelled; it may also have carried other news, so the query is
 * fetched once more afterwards. Without a fetch on its way nothing is fetched again.
 */
async function putChanged<T>(client: QueryClient, queryKey: QueryKey, update: (current: T | undefined) => T | undefined) {
  const fetching = client.isFetching({ queryKey, exact: true }) > 0;
  if (fetching) await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData<T>(queryKey, update);
  if (fetching) void client.invalidateQueries({ queryKey, exact: true });
}

/** Swap one work's rows of the library list, keeping where they were. */
async function replaceLibraryRows(client: QueryClient, mediaId: number, rows: LibraryRecord[]) {
  // Without a loaded list there is nothing to swap rows into, so fetch it with them.
  if (!client.getQueryData(queryKeys.library.all)) {
    void client.invalidateQueries({ queryKey: queryKeys.library.all, exact: true });
    return;
  }
  await putChanged<LibraryRecord[]>(client, queryKeys.library.all, (current) => {
    if (!current) return current;
    const index = current.findIndex((entry) => entry.item.id === mediaId);
    const others = current.filter((entry) => entry.item.id !== mediaId);
    const position = index < 0 ? others.length : current.slice(0, index).filter((entry) => entry.item.id !== mediaId).length;
    return [...others.slice(0, position), ...rows, ...others.slice(position)];
  });
}

/**
 * One work's library rows fetched again. A change saved while they were on the way has already put
 * newer rows in the list, so then the whole list is fetched again instead of putting back older rows.
 */
export async function refetchLibraryRows(client: QueryClient, mediaId: number, fetchRows: () => Promise<LibraryRecord[]>) {
  // Counted rather than timed, so two writes in the same millisecond still differ.
  const before = client.getQueryState(queryKeys.library.all)?.dataUpdateCount;
  const rows = await fetchRows().catch(() => null);
  if (rows && client.getQueryState(queryKeys.library.all)?.dataUpdateCount === before) {
    await replaceLibraryRows(client, mediaId, rows);
    return;
  }
  await client.invalidateQueries({ queryKey: queryKeys.library.all, exact: true });
}

export async function applyTrackingChange(client: QueryClient, change: TrackingChange) {
  await Promise.all([
    putChanged(client, queryKeys.library.trackings(change.media_id), () => change.trackings),
    replaceLibraryRows(client, change.media_id, change.library)
  ]);
  return invalidateRecordViews(client, change.media_id);
}

/** A watch's change also carries its season's watch list, which therefore is not fetched again. */
export async function applyEpisodeWatchChange(client: QueryClient, change: EpisodeWatchChange) {
  await Promise.all([
    putChanged(client, queryKeys.library.trackings(change.media_id), () => change.trackings),
    replaceLibraryRows(client, change.media_id, change.library),
    putChanged(client, queryKeys.library.episodeWatches(change.media_id, change.season_number), () => change.watches)
  ]);
  return invalidateRecordViews(client, change.media_id, { watches: false });
}

export async function applyItemChange(client: QueryClient, change: ItemChange) {
  await Promise.all([
    putChanged(client, queryKeys.library.item(change.item.id), () => change.item),
    replaceLibraryRows(client, change.item.id, change.library)
  ]);
  // Lists, the timeline and the calendar show the work's poster and category; the stats count by category.
  return Promise.all([queryKeys.lists.all, queryKeys.lists.detailRoot, queryKeys.timeline, queryKeys.releaseEvents.all, queryKeys.stats.summary, queryKeys.stats.replayRoot]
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
