import type { QueryClient } from "@tanstack/react-query";

import type { MediaList, MediaListSummary } from "../types/lists";
import { queryKeys } from "./queryKeys";

export function cacheMediaList(client: QueryClient, updated: MediaList, moveToFront = true) {
  client.setQueryData<MediaList>(queryKeys.lists.detail(updated.id), updated);
  client.setQueryData<MediaListSummary[]>(queryKeys.lists.all, (current) => {
    if (!moveToFront) {
      return current?.map((item) => item.id === updated.id ? updated : item) ?? [updated];
    }
    return [updated, ...(current ?? []).filter((item) => item.id !== updated.id)];
  });
}

export function invalidateListMemberships(client: QueryClient) {
  return client.invalidateQueries({ queryKey: queryKeys.lists.memberships });
}

export function removeMediaList(client: QueryClient, listId: number) {
  client.setQueryData<MediaListSummary[]>(queryKeys.lists.all, (current) => current?.filter((item) => item.id !== listId));
  client.removeQueries({ exact: true, queryKey: queryKeys.lists.detail(listId) });
  // The server took the list off the home too.
  return Promise.all([invalidateListMemberships(client), client.invalidateQueries({ queryKey: queryKeys.preferences })]);
}
