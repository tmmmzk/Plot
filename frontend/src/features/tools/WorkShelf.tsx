import { useT } from "../../i18n";
import { useDraggable } from "@dnd-kit/core";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { getShelfPage, type ShelfGroupFilter, type ShelfSort } from "../../api/library";
import { getMediaList, listMediaLists } from "../../api/lists";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterGridFrame } from "../../components/poster/PosterLayout";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { ActionButton, LoadingSpinner, LoadingState, Notice, Select, TextInput } from "../../components/ui";
import { cx } from "../../lib/cx";
import { queryKeys } from "../../lib/queryKeys";
import { useSearchQuery } from "../../lib/searchQuery";
import type { UserPreferences } from "../../types/preferences";
import { type BoardWork, boardWorkFromLibrary, libraryShelfGroups, listShelfGroup, type ShelfGrouping } from "./workShelfModel";
import { FoldSection } from "./FoldSection";
import styles from "./collage.module.css";

/** The library by status or type, or one of the user's lists. */
type ShelfView = ShelfGrouping | `list:${number}`;

/**
 * The library's or a list's works, filtered by title, to place on a board. Pressing a work adds it or takes it off,
 * dragging places it, and each group fills the empty cells in the order it shows. A library group reads its works
 * page by page and asks the server for its fill, as it may not have read them all; a list's works are all at hand.
 * Filling waits while another fill is on its way and while the search has not caught up with the box.
 */
export function WorkShelf({ className, filling, locale, onFillGroup, onFillWorks, onToggle, placedKeys }: {
  className?: string;
  filling: boolean;
  locale: UserPreferences["locale"];
  onFillGroup: (group: ShelfGroupFilter, sort: ShelfSort, query: string) => void;
  onFillWorks: (works: BoardWork[]) => void;
  onToggle: (work: BoardWork) => void;
  placedKeys: Set<string>;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const query = useSearchQuery(text);
  const [view, setView] = useState<ShelfView>("status");
  const [sort, setSort] = useState<ShelfSort>("score");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listId = view.startsWith("list:") ? Number(view.slice(5)) : null;
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const listQuery = useQuery({ queryKey: queryKeys.lists.detail(listId ?? undefined), queryFn: ({ signal }) => getMediaList(listId!, signal), enabled: listId !== null });
  const listGroup = useMemo(() => listId !== null && listQuery.data ? listShelfGroup(listQuery.data, query) : null, [listId, listQuery.data, query]);
  const groups = listId === null ? libraryShelfGroups(t, view as ShelfGrouping) : [];
  const fillDisabled = filling || query !== text.trim();
  // How many works each group has under the search and order shown, so the shelf can say when none has any.
  const [totals, setTotals] = useState<Record<string, number>>({});
  const countKey = (key: string) => JSON.stringify([key, sort, query]);
  const report = useCallback((key: string, total: number) => setTotals((current) => current[key] === total ? current : { ...current, [key]: total }), []);
  const empty = groups.length > 0 && groups.every((group) => totals[countKey(group.key)] === 0);
  const grid = (works: BoardWork[]) => (
    <PosterGridFrame className={styles.shelfGrid} compact>
      {works.map((work) => <ShelfItem key={work.key} onToggle={onToggle} placed={placedKeys.has(work.key)} work={work} />)}
    </PosterGridFrame>
  );

  return (
    <section aria-label={t("common.posterCards.workList")} className={cx(styles.shelf, className)}>
      <TextInput aria-label={t("tools.shelf.search")} placeholder={t("lists.items.searchTitle")} type="search" value={text} onChange={(event) => setText(event.target.value)} />
      <div className={styles.shelfFilters}>
        <Select aria-label={t("tools.shelf.group")} value={view} onChange={(event) => setView(event.target.value as ShelfView)}>
          <option value="status">{t("tools.shelf.byStatus")}</option>
          <option value="type">{t("tools.shelf.byType")}</option>
          {!!listsQuery.data?.length && (
            <optgroup label={t("lists.view.title")}>
              {listsQuery.data.map((list) => <option key={list.id} value={`list:${list.id}`}>{list.title}</option>)}
            </optgroup>
          )}
        </Select>
        {listId === null && (
          <Select aria-label={t("tools.shelf.sort")} value={sort} onChange={(event) => setSort(event.target.value as ShelfSort)}>
            <option value="score">{t("tools.shelf.highestScore")}</option>
            <option value="recent">{t("tools.shelf.recent")}</option>
          </Select>
        )}
      </div>
      <div className={styles.shelfScroll} ref={scrollRef}>
        {listId !== null && (listQuery.isPending ? <LoadingState label={t("app.loading.list")} />
          : listQuery.error && <Notice state="error">{listQuery.error.message}</Notice>)}
        {listGroup && (
          <FoldSection
            action={listGroup.works.length > 0 && <ActionButton disabled={fillDisabled} onClick={() => onFillWorks(listGroup.works)} size="compact">{t("tools.shelf.fill")}</ActionButton>}
            count={listGroup.works.length}
            title={listGroup.label}
          >
            {listGroup.works.length ? grid(listGroup.works) : <Notice>{query ? t("tools.shelf.noMatches") : t("tools.shelf.emptyList")}</Notice>}
          </FoldSection>
        )}
        {groups.map((group) => (
          <LibraryShelfGroup
            fillDisabled={fillDisabled}
            filter={group.filter}
            key={group.key}
            label={group.label}
            locale={locale}
            onFill={() => onFillGroup(group.filter, sort, query)}
            onToggle={onToggle}
            onTotal={(total) => report(countKey(group.key), total)}
            placedKeys={placedKeys}
            query={query}
            scrollRef={scrollRef}
            sort={sort}
            groupKey={group.key}
          />
        ))}
        {empty && <Notice>{query ? t("tools.shelf.noMatches") : t("tools.shelf.emptyLibrary")}</Notice>}
      </div>
    </section>
  );
}

/**
 * A library group's works, read page by page as the end of the group comes into view, hidden when it has none. The
 * pages are dropped once the shelf is gone, and read again when a record changes. Another search or order keeps the
 * works shown, dimmed, until its own come.
 */
function LibraryShelfGroup({ fillDisabled, filter, groupKey, label, locale, onFill, onToggle, onTotal, placedKeys, query, scrollRef, sort }: {
  fillDisabled: boolean;
  filter: ShelfGroupFilter;
  groupKey: string;
  label: string;
  locale: UserPreferences["locale"];
  onFill: () => void;
  onToggle: (work: BoardWork) => void;
  onTotal: (total: number) => void;
  placedKeys: Set<string>;
  query: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  sort: ShelfSort;
}) {
  const t = useT();
  const endRef = useRef<HTMLDivElement | null>(null);
  const pages = useInfiniteQuery({
    queryKey: queryKeys.library.shelf(groupKey, sort, query, locale),
    queryFn: ({ pageParam, signal }) => getShelfPage(filter, sort, query, locale, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    placeholderData: keepPreviousData,
    gcTime: 0
  });
  const { data, error, fetchNextPage, hasNextPage, isError, isFetching, isFetchingNextPage, isFetchNextPageError, isPending, isPlaceholderData, refetch } = pages;
  const total = data?.pages[0]?.total ?? undefined;
  useEffect(() => {
    if (!isPlaceholderData && total !== undefined) onTotal(total);
  }, [isPlaceholderData, onTotal, total]);
  // A board holds a work by its key: one renamed while the pages were read, or works restored without their provider
  // that share a key, show once, as a fill counts them.
  const works = useMemo(() => {
    const seen = new Set<string>();
    return (data?.pages ?? []).flatMap((page) => page.items).map((row) => boardWorkFromLibrary(row.item)).filter((work) => !seen.has(work.key) && !!seen.add(work.key));
  }, [data]);
  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasNextPage || isFetching || isError) return;
    // The shelf scrolls by itself beside the board; on a phone the page scrolls it, so the window is watched instead.
    const scroller = scrollRef.current;
    const root = scroller && getComputedStyle(scroller).overflowY !== "visible" ? scroller : null;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
    }, { root, rootMargin: "240px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isError, isFetching, scrollRef]);
  if (!isPlaceholderData && total === 0) return null;
  return (
    <FoldSection
      // While another search's or order's works stand in, a fill would go by the one not shown yet.
      action={works.length > 0 && <ActionButton disabled={fillDisabled || isPlaceholderData} onClick={onFill} size="compact">{t("tools.shelf.fill")}</ActionButton>}
      count={total}
      title={label}
    >
      {isPending ? <PosterGridSkeleton className={styles.shelfGrid} compact count={6} /> : !data && error ? (
        <div className={styles.shelfStatus}>
          <Notice state="error">{error.message}</Notice>
          <ActionButton onClick={() => void refetch()} size="compact">{t("app.retry")}</ActionButton>
        </div>
      ) : (
        <PosterGridFrame aria-busy={isPlaceholderData || undefined} className={cx(styles.shelfGrid, styles.shelfResults)} compact>
          {works.map((work) => <ShelfItem key={work.key} onToggle={onToggle} placed={placedKeys.has(work.key)} work={work} />)}
          {isFetchingNextPage && <div className={styles.shelfStatus}><LoadingSpinner label={t("lists.items.loadingLibrary")} /></div>}
          {isError && (
            <div className={styles.shelfStatus}>
              <Notice state="error">{error.message}</Notice>
              <ActionButton onClick={() => void (isFetchNextPageError ? fetchNextPage({ cancelRefetch: false }) : refetch())} size="compact">{t("app.retry")}</ActionButton>
            </div>
          )}
          <div aria-hidden="true" className={styles.shelfStatus} ref={endRef} />
        </PosterGridFrame>
      )}
    </FoldSection>
  );
}

function ShelfItem({ onToggle, placed, work }: { onToggle: (work: BoardWork) => void; placed: boolean; work: BoardWork }) {
  const t = useT();
  const id = useId();
  const { isDragging, listeners, setNodeRef } = useDraggable({ id: `shelf:${id}`, data: { work }, disabled: placed });
  return (
    <PosterCardSlot {...listeners} className={cx(styles.shelfItem, isDragging && styles.shelfItemDragging)} ref={setNodeRef}>
      <PosterButton label={placed ? t("lists.items.remove", { title: work.title }) : t("tools.shelf.add", { title: work.title })} onOpen={() => onToggle(work)} placeholder={t("lists.items.work")} posterUrl={work.posterUrl} selected={placed} title={work.title} />
    </PosterCardSlot>
  );
}
