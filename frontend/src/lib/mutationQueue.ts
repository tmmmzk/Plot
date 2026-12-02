import { hashKey, type MutationKey, type QueryClient, type QueryKey } from "@tanstack/react-query";

// The readings waiting for their changes to land, per client, each done once it has been read.
const waiting = new WeakMap<QueryClient, Map<string, Promise<void>>>();

/**
 * Puts what a save answered into one cached query. A read of it still on its way, whether it left before the save or
 * while the save was on its way (a retry, a screen opened again), would land later with what the server held before,
 * so it is cancelled just before the answer goes in; it may also have carried other news, so the query is read once
 * more afterwards. Without a read on its way nothing is read again.
 */
export async function putChanged<T>(client: QueryClient, queryKey: QueryKey, update: (current: T | undefined) => T | undefined) {
  const fetching = client.isFetching({ queryKey, exact: true }) > 0;
  if (fetching) await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData<T>(queryKey, update);
  if (fetching) void client.invalidateQueries({ queryKey, exact: true });
}

/**
 * Reads queries again after a change, done when they have been read. A reading with data already shown is replaced by a
 * new one, which whoever waited on the old one waits on instead. A first reading still on its way would be kept as it
 * is, though it may have been taken before the change, so it is dropped first; the new reading starts at once, so a
 * wait on it does not end early.
 */
export function readAgain(client: QueryClient, queryKey: QueryKey, exact = false) {
  const filters = { queryKey, exact };
  void client.cancelQueries({ ...filters, predicate: ({ state }) => state.data === undefined && state.fetchStatus !== "idle" }, { silent: true });
  return client.invalidateQueries(filters);
}

/**
 * Reads `queryKey` again once every change of a kind has landed, whether each succeeded or not, and is done once it has
 * been read. Changes shown ahead of the server are put right by one reading after the last of them rather than by each
 * answer, as a reading taken while another change is still on its way would put back what that change shows.
 *
 * With no change on its way it reads at once. Called from a change's own callbacks it waits for that change too, so
 * those leave it running rather than wait for it. Callers asking for the same reading while it waits share it. It is
 * done when TanStack's refetch is, which is at once for a reading paused while offline.
 */
export function readAgainWhenSettled(client: QueryClient, mutationKey: MutationKey, queryKey: QueryKey): Promise<void> {
  if (client.isMutating({ mutationKey }) === 0) return readAgain(client, queryKey);
  const readings = waiting.get(client) ?? new Map<string, Promise<void>>();
  waiting.set(client, readings);
  const reading = hashKey([mutationKey, queryKey]);
  const shared = readings.get(reading);
  if (shared) return shared;
  const read = new Promise<void>((resolve) => {
    const unsubscribe = client.getMutationCache().subscribe(() => {
      if (client.isMutating({ mutationKey }) > 0) return;
      unsubscribe();
      readings.delete(reading);
      resolve(readAgain(client, queryKey));
    });
  });
  readings.set(reading, read);
  return read;
}

/**
 * Restarts the readings of `queryKey` on their way when a change of the kind is made, from its `onMutate`, so an answer
 * read before the change cannot land over what it shows. A reading on its way is dropped and taken again once the changes
 * have landed, one waiting offline too, which would otherwise have gone on when the connection came back. Readings
 * started later, while the change is on its way, are left to whoever starts them.
 */
export async function restartReadings(client: QueryClient, mutationKey: MutationKey, queryKey: QueryKey) {
  const onItsWay = client.getQueryCache().findAll({ queryKey }).some(({ state }) => state.fetchStatus !== "idle");
  if (onItsWay) void readAgainWhenSettled(client, mutationKey, queryKey);
  await client.cancelQueries({ queryKey });
}
