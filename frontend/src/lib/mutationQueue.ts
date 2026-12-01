import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Reads queries again, dropping a reading already on its way. TanStack would otherwise keep a first reading still on its
 * way, one that can have been taken before the changes just made.
 */
export async function readAgain(client: QueryClient, queryKey: QueryKey) {
  await client.cancelQueries({ queryKey });
  return client.invalidateQueries({ queryKey });
}
