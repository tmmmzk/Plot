import type { QueryClient } from "@tanstack/react-query";

import type { MediaList, MediaListSummary } from "../types/lists";
import { putChanged } from "./mutationQueue";
import { queryKeys } from "./queryKeys";

export function cacheMediaList(client: QueryClient, updated: MediaList, moveToFront = true) {
  return Promise.all([
    putChanged<MediaList>(client, queryKeys.lists.detail(updated.id), () => updated),
    putChanged<MediaListSummary[]>(client, queryKeys.lists.all, (current) => {
      if (!moveToFront) {
        return current?.map((item) => item.id === updated.id ? updated : item) ?? [updated];
      }
      return [updated, ...(current ?? []).filter((item) => item.id !== updated.id)];
    })
  ]);
}

export function invalidateListMemberships(client: QueryClient) {
  return client.invalidateQueries({ queryKey: queryKeys.lists.memberships });
}

export async function removeMediaList(client: QueryClient, listId: number) {
  client.removeQueries({ exact: true, queryKey: queryKeys.lists.detail(listId) });
  await putChanged<MediaListSummary[]>(client, queryKeys.lists.all, (current) => current?.filter((item) => item.id !== listId));
  // The server took the list off the home too.
  await Promise.all([invalidateListMemberships(client), client.invalidateQueries({ queryKey: queryKeys.preferences })]);
}
