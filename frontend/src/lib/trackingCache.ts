import type { QueryClient } from "@tanstack/react-query";
import type { LibrarySummary } from "../types/library";
import { queryKeys } from "./queryKeys";

/** A tracking mutation can also change its TV parent, episode watches and list projections. */
export function invalidateTrackingQueries(client: QueryClient, mediaId?: number) {
  return Promise.all([
    queryKeys.library.all,
    queryKeys.library.trackings(mediaId),
    queryKeys.library.events(mediaId),
    queryKeys.library.episodeWatches(mediaId),
    queryKeys.statsActivity,
    queryKeys.timeline,
    queryKeys.releaseCalendar.all,
    queryKeys.lists.all,
    queryKeys.lists.detailRoot
  ].map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function removeTrackingEntries(client: QueryClient, mediaId: number, ids: number[]) {
  const removed = new Set(ids);
  const withoutDeleted = (entries: LibrarySummary[] | undefined) => entries?.filter((entry) => !removed.has(entry.id));
  client.setQueryData<LibrarySummary[]>(queryKeys.library.all, withoutDeleted);
  client.setQueryData<LibrarySummary[]>(queryKeys.library.trackings(mediaId), withoutDeleted);
  for (const id of ids) client.removeQueries({ exact: true, queryKey: queryKeys.library.detail(id) });
}
