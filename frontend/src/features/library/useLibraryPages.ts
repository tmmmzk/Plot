import { useMemo } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";

import { getLibraryPage, type LibraryView } from "../../api/library";
import { useNextPages } from "../../lib/nextPages";
import { queryKeys } from "../../lib/queryKeys";

/**
 * A library view read page by page as the screen's end comes into view. The server orders and cuts the view; a change
 * elsewhere (another tab or device) shows when the screen is seen again.
 */
export function useLibraryPages(view: LibraryView) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.library.page(view),
    queryFn: ({ pageParam, signal }) => getLibraryPage(view, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    // Another search or order in the same category keeps the cards shown until its own arrive; another category is
    // another screen, which starts empty.
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true
  });
  const { data, hasNextPage, isPlaceholderData, isSuccess } = query;
  // The pages in order. A record another device moved while they were read can come twice; it shows once. A card
  // changed into another category leaves before the pages are read again.
  const rows = useMemo(() => {
    const seen = new Set<number>();
    return (data?.pages ?? []).flatMap((page) => page.items)
      .filter((row) => row.item.classification.effective === view.category && !seen.has(row.id) && !!seen.add(row.id));
  }, [data, view.category]);
  const { loadMore, retry } = useNextPages(query);
  // Empty is this view's own answer: the cards kept from another search or order while this one comes say nothing of it.
  return { query, rows, loadMore, retry, empty: isSuccess && !isPlaceholderData && !rows.length && !hasNextPage };
}
