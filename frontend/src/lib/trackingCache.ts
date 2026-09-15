import type { QueryClient } from "@tanstack/react-query";
import type { LibrarySummary } from "../types";

/** A tracking mutation can also change its TV parent, episode watches and list projections. */
export function invalidateTrackingQueries(client: QueryClient, mediaId?: number) {
  const scoped = (key: string) => mediaId === undefined ? [key] : [key, mediaId];
  return Promise.all([
    ["library"], scoped("media-trackings"), scoped("media-events"),
    scoped("episode-watches"), ["stats-activity"], ["timeline"], ["release-calendar"],
    ["mediaLists"], ["mediaList"]
  ].map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function removeTrackingEntries(client: QueryClient, mediaId: number, ids: number[]) {
  const removed = new Set(ids);
  const withoutDeleted = (entries: LibrarySummary[] | undefined) => entries?.filter((entry) => !removed.has(entry.id));
  client.setQueryData<LibrarySummary[]>(["library"], withoutDeleted);
  client.setQueryData<LibrarySummary[]>(["media-trackings", mediaId], withoutDeleted);
  for (const id of ids) client.removeQueries({ exact: true, queryKey: ["library", id] });
}
