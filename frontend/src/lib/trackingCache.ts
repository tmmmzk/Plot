import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import type { EpisodeWatchChange, HomeSection, ItemChange, LibraryPage, LibraryRecord, TrackingChange } from "../types/library";
import { cardRecords, getLatestEntries } from "./librarySelectors";
import { markLibraryChanged } from "./libraryChanges";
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

/** The record an address or a provider lookup answered with; a lookup keeps it with the change count it was asked under. */
function answeredRecord(data: unknown) {
  const answer = data as LibraryRecord | { record: LibraryRecord | null } | null | undefined;
  return answer && "record" in answer ? answer.record : answer;
}

/**
 * Read cached queries again after a change. A read already on its way may have started before the change, and one
 * that is a query's first read would be kept as fresh, so it is cancelled first.
 */
async function readAgain(client: QueryClient, queryKey: QueryKey) {
  await client.cancelQueries({ queryKey });
  return client.invalidateQueries({ queryKey });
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

/**
 * Put one work's change into the library pages loaded so far, and read them again from the start: a change can move a
 * card across a page's edge or out of the view, which only the server's order places. A card stays where it was as
 * what it now is: with every playthrough shown, its record; with the latest shown, its work's or season's latest,
 * which another playthrough added or deleted changes. Pages on their way left before the change, so they are
 * cancelled first. The new order arrives in the background.
 */
async function refreshLibraryPages(client: QueryClient, mediaId: number, rows: LibraryRecord[]) {
  const queryKey = queryKeys.library.pageRoot;
  await client.cancelQueries({ queryKey });
  const cards = cardRecords(rows);
  const records = new Map(cards.map((row) => [row.id, row]));
  const latest = latestCards(rows);
  for (const [key, data] of client.getQueriesData<InfiniteData<LibraryPage, number>>({ queryKey })) {
    if (!data) continue;
    const [, , { duplicates }] = key as ReturnType<typeof queryKeys.library.page>;
    const now = (row: LibraryRecord) => duplicates === "latest" ? latest.get(row.scope.season_number) : records.get(row.id);
    client.setQueryData<InfiniteData<LibraryPage, number>>(key, {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.flatMap((row) => row.item.id !== mediaId ? [row] : now(row) ?? [])
      }))
    });
  }
  void client.invalidateQueries({ queryKey });
  void readAgain(client, queryKeys.library.counts);
}

/** A work's cards, its own and each season's latest playthrough, by season. */
function latestCards(rows: LibraryRecord[]) {
  return new Map(getLatestEntries(cardRecords(rows)).map((row) => [row.scope.season_number, row]));
}

/**
 * Put one work's change into the home's sections, and read them again. A card stays where it was as its work's or
 * season's latest now, so a quick progress step shows at once; which cards each section holds, the server says in the
 * background. A read on its way left before the change, so it is cancelled first.
 */
async function refreshHomeSections(client: QueryClient, mediaId: number, rows: LibraryRecord[]) {
  const queryKey = queryKeys.library.homeRoot;
  await client.cancelQueries({ queryKey });
  const latest = latestCards(rows);
  client.setQueriesData<HomeSection[]>({ queryKey }, (sections) => sections?.map((section) => ({
    ...section,
    items: section.items.flatMap((row) => row.item.id !== mediaId ? [row] : latest.get(row.scope.season_number) ?? [])
  })));
  void client.invalidateQueries({ queryKey });
}

/**
 * Swap one work's rows of the library list, keeping where they were, and its cards on the library pages loaded so far
 * and on the home; the addresses and provider works screens asked about, and search results, are read again.
 */
async function replaceLibraryRows(client: QueryClient, mediaId: number, rows: LibraryRecord[]) {
  markLibraryChanged(client);
  await Promise.all([refreshLibraryPages(client, mediaId, rows), refreshHomeSections(client, mediaId, rows)]);
  // A change can move the work to another address, remove the record an address opened on, or put a provider's work in
  // the library or take it out. A first answer on its way left before the change, so it is asked again rather than
  // joined. A deleted work's answers kept for screens not on show go, so going back to one does not draw the work while
  // it is asked again.
  for (const queryKey of [queryKeys.library.addressRoot, queryKeys.library.lookupRoot]) {
    if (!rows.length) {
      client.removeQueries({
        queryKey,
        type: "inactive",
        predicate: (query) => answeredRecord(query.state.data)?.item.id === mediaId
      });
    }
    void readAgain(client, queryKey);
  }
  // Search results say which works are in the library, and the collage shelf groups works by status and score; they
  // are read again when shown.
  void readAgain(client, queryKeys.search.numberedRoot);
  void readAgain(client, queryKeys.library.shelfRoot);
  // Without a loaded list there is nothing to swap rows into, so fetch it with them. Its first read may be on its way
  // from before the change, and a read again would join it rather than start over, so it is cancelled first.
  if (!client.getQueryData(queryKeys.library.all)) {
    await client.cancelQueries({ queryKey: queryKeys.library.all, exact: true });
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
  // The list, and the pages and counts read from the same records.
  await readAgain(client, queryKeys.library.all);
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
  // Lists, the timeline, the calendar, the score ranking and Replay show the work's poster and category; the stats count
  // by category.
  return Promise.all([queryKeys.lists.all, queryKeys.lists.detailRoot, queryKeys.timeline, queryKeys.releaseEvents.all, queryKeys.stats.all]
    .map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** For changes whose response does not carry the records, such as an import or a reset; every work without an ID. */
export function invalidateTrackingQueries(client: QueryClient, mediaId?: number) {
  markLibraryChanged(client);
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) }),
    ...(mediaId === undefined ? [client.invalidateQueries({ queryKey: queryKeys.library.item() })] : []),
    // The list, its pages and counts, and what addresses and provider works answer.
    readAgain(client, queryKeys.library.all),
    readAgain(client, queryKeys.search.numberedRoot),
    invalidateRecordViews(client, mediaId)
  ]);
}
