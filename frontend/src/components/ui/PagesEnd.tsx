import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { cx } from "../../lib/cx";
import { type NextPages, useNextPages } from "../../lib/nextPages";
import { ActionButton } from "./ActionButton";
import { LoadingSpinner } from "./LoadingSpinner";
import { LoadError } from "./Notice";
import styles from "./pages-end.module.css";

/**
 * The end of a list read page by page, put last in the box the list scrolls in, or with `inPage` last in a list the
 * page itself scrolls. It reads the next page as it comes within 240px of that box's or the window's view, as [`useNextPages`](../../lib/nextPages.ts) allows, and again as each read ends, so
 * pages that leave it in view are followed by the next. Below the items it shows the next page's spinner, given
 * `loadingLabel`, and a failed read with its retry, held while a read is on its way. Given `more`, the pages wait for
 * its button instead.
 */
export function PagesEnd({ className, inPage = false, loadingLabel, more, pages }: {
  /** For the spinner, the button and the failed read. */
  className?: string; inPage?: boolean; loadingLabel?: string; more?: string;
  pages: NextPages & Pick<UseInfiniteQueryResult, "dataUpdatedAt" | "error" | "isFetchingNextPage">;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const { loadMore, ready, retry } = useNextPages(pages);
  const { dataUpdatedAt } = pages;
  // Watched anew whenever pages arrive: a page that left the end in view tells an observer already watching nothing.
  useEffect(() => {
    const end = endRef.current;
    if (!end || !ready || more) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { root: inPage ? null : end.parentElement, rootMargin: "240px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [dataUpdatedAt, inPage, loadMore, more, ready]);
  const status = cx(styles.row, styles.status, className);
  return <>
    {loadingLabel && pages.isFetchingNextPage && <div className={status}><LoadingSpinner label={loadingLabel} /></div>}
    {more && ready && <div className={status}><ActionButton size="compact" onClick={loadMore}>{more}</ActionButton></div>}
    {pages.isError && <LoadError className={cx(styles.row, className)} disabled={pages.isFetching} message={pages.error?.message} onRetry={retry} />}
    <div aria-hidden="true" className={styles.row} ref={endRef} />
  </>;
}
