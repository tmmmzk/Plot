import { type QueryClient, type QueryKey, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";

import { addCatalogMediaToList, addLibraryMediaToList, type ListWork, removeMediaFromList } from "../../api/lists";
import { useToast } from "../../components/feedback/Toast";
import { workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaList } from "../../types/lists";
import type { SearchResult, StoredMediaType } from "../../types/media";

/**
 * Putting works in lists and taking them out, for every screen that does: the detail screen's lists and the list
 * screen's picker. Changes for a list are saved one after another in the order pressed, also across the screens and
 * dialogs that make them. Nothing is written to the screen's data ahead of the server: a screen lays the changes still
 * on their way over what it has read, as `useListPicks` and `useWorkListPicks` give them. Once a change has landed,
 * whether it succeeded or not, the list, the lists and which lists hold which works are read again, the change still
 * on its way until they have been, so what it shows does not flicker back.
 */

/** A work as list changes name it: by library ID once it has one, and by provider identity. */
export type ListWorkRef = { id?: number; media_type: StoredMediaType; source: { provider: string; id: string } };

/** A work put in from the library or from a search, or taken out. */
export type ListItemChange =
  | { kind: "library"; work: ListWorkRef & { id: number } }
  | { kind: "catalog"; result: SearchResult }
  | { kind: "remove"; work: ListWorkRef };

type ListItemChangeVariables = { change: ListItemChange; listId: number };

// Every list's changes; a list's own are `[...LIST_ITEM_CHANGE_KEY, listId]`.
const LIST_ITEM_CHANGE_KEY = ["listItemChange"] as const;

/**
 * The key a work goes by in list changes and pickers: its provider identity, alike for a library work, a search result
 * and a list's item, or its library ID when it has no provider ID.
 */
export function listWorkKey(work: ListWorkRef): string {
  return work.source.id ? workKey(work) : `media:${work.id}`;
}

/** The keys of the works a list holds, to look a card up by `listWorkKey`. */
export function listItemKeys(items: ListWorkRef[]): Set<string> {
  return new Set(items.map(listWorkKey));
}

function changedWork(change: ListItemChange): ListWorkRef {
  return change.kind === "catalog" ? change.result : change.work;
}

function sendChange(listId: number, change: ListItemChange): Promise<MediaList> {
  if (change.kind === "library") return addLibraryMediaToList(listId, change.work.id);
  if (change.kind === "catalog") return addCatalogMediaToList(listId, change.result);
  // A work just put in from a search goes out by its provider identity, as its library ID is not known yet.
  const { work } = change;
  const target: ListWork = work.id === undefined ? { mediaType: work.media_type, source: work.source } : { mediaId: work.id };
  return removeMediaFromList(listId, target);
}

/**
 * Reads queries again once a change has landed, done when they have been read. A reading with data already shown is
 * replaced by a new one, which whoever waited on the old one waits on instead. A first reading still on its way would
 * be kept as it is, though it may have been taken before the change, so it is dropped first; the new reading starts
 * at once, so another change's wait on it does not end early.
 */
function readAgain(client: QueryClient, queryKey: QueryKey, exact = false) {
  const filters = { queryKey, exact };
  void client.cancelQueries({ ...filters, predicate: ({ state }) => state.data === undefined && state.fetchStatus !== "idle" }, { silent: true });
  return client.invalidateQueries(filters);
}

/** Puts works in one list or takes them out, each change waiting for the ones before it for that list. */
export function useListItemChange(listId: number | undefined) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const mutation = useMutation({
    mutationKey: [...LIST_ITEM_CHANGE_KEY, listId],
    // The queue belongs to the query client, so it holds while the screens making the changes come and go.
    scope: { id: `list-items:${listId}` },
    mutationFn: ({ change, listId }: ListItemChangeVariables) => sendChange(listId, change),
    // The change already shows, so a success says nothing more; a refusal is told, and the reading puts it back.
    onError: (error) => showToast(error.message, "error"),
    // `lists.all` is exact, as the smart lists' previews are read under it.
    onSettled: (_answer, _error, { listId }) => Promise.all([
      readAgain(queryClient, queryKeys.lists.detail(listId), true),
      readAgain(queryClient, queryKeys.lists.all, true),
      readAgain(queryClient, queryKeys.lists.memberships)
    ])
  });
  return (change: ListItemChange) => {
    if (listId !== undefined) mutation.mutate({ change, listId });
  };
}

function usePendingChanges(include: (variables: ListItemChangeVariables) => boolean) {
  return useMutationState({
    filters: {
      mutationKey: LIST_ITEM_CHANGE_KEY,
      status: "pending",
      predicate: (mutation) => include(mutation.state.variables as ListItemChangeVariables)
    },
    select: (mutation) => mutation.state.variables as ListItemChangeVariables
  });
}

/** A list's changes still on their way, by `listWorkKey`, and whether each puts the work in. A later change wins. */
export function useListPicks(listId: number | undefined): ReadonlyMap<string, boolean> {
  const pending = usePendingChanges((variables) => variables.listId === listId);
  return new Map(pending.map(({ change }) => [listWorkKey(changedWork(change)), change.kind !== "remove"]));
}

/** A work's changes still on their way, by list, and whether each puts it in. A later change wins. */
export function useWorkListPicks(work: ListWorkRef): ReadonlyMap<number, boolean> {
  const key = listWorkKey(work);
  const pending = usePendingChanges(({ change }) => listWorkKey(changedWork(change)) === key);
  return new Map(pending.map(({ change, listId }) => [listId, change.kind !== "remove"]));
}
