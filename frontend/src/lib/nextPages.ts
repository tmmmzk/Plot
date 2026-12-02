import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { useCallback } from "react";

export type NextPages = Pick<UseInfiniteQueryResult, "fetchNextPage" | "hasNextPage" | "isError" | "isFetching" | "isFetchNextPageError" | "refetch">;

/**
 * How a list read page by page reads on ([library list](../../../docs/reference/library-list.md#페이지-받기)). The next
 * page waits for the pages being read again, which it would otherwise cut short and append to the old ones. After any
 * failure, of the next page or of reading the pages again, it waits for the user: the pages held may be in the old order,
 * and a page cut from the new one could repeat or leave out an item. The retry reads again whichever failed.
 */
export function useNextPages({ fetchNextPage, hasNextPage, isError, isFetching, isFetchNextPageError, refetch }: NextPages) {
  const ready = hasNextPage && !isFetching && !isError;
  const loadMore = useCallback(() => {
    // A read again that started since this render finishes first.
    if (ready) void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, ready]);
  const retry = useCallback(() => void (isFetchNextPageError ? fetchNextPage({ cancelRefetch: false }) : refetch()), [fetchNextPage, isFetchNextPageError, refetch]);
  return { loadMore, ready, retry };
}
