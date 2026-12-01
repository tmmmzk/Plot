import { useT } from "../../i18n";
import { faCheck, faPlus } from "@fortawesome/free-solid-svg-icons";
import { keepPreviousData, type UseInfiniteQueryResult, useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import { getLibraryWorksPage, LIBRARY_SEARCH_MAX_LENGTH } from "../../api/library";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterGridFrame, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { SearchResultAction } from "../../components/search/SearchLayout";
import { ActionButton, LoadingSpinner, Notice, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { getCategoryLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { useSearchQuery } from "../../lib/searchQuery";
import type { LibraryPage } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import pickerStyles from "./picker.module.css";

type LibraryWork = LibraryPage["items"][number]["item"];

/**
 * The library's works by title, searched and read page by page as the end of the grid comes into view, each added with
 * a click: what a dialog picking library works shows. They are dropped once the picker is gone, so another opening reads
 * the library as it is then. A failed read stops the pages until retried. Given `pendingKey` (`media:{id}`) while a
 * work is being added, no other can be.
 */
export function LibraryWorkPicker({ added, emptyLabel, labels, locale, onAdd, onTextChange, pendingKey = "", text }: {
  added: (work: LibraryWork) => boolean; emptyLabel: string; labels: PickerLabels; locale: UserPreferences["locale"]; onAdd: (work: LibraryWork) => void;
  onTextChange: (text: string) => void; pendingKey?: string; text: string;
}) {
  const t = useT();
  const query = useSearchQuery(text);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const pages = useInfiniteQuery({
    queryKey: queryKeys.library.works(query, locale),
    queryFn: ({ pageParam, signal }) => getLibraryWorksPage(query, locale, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    // Another search keeps the works shown until its own arrive.
    placeholderData: keepPreviousData,
    gcTime: 0
  });
  const { data, isPending, isPlaceholderData, isSuccess } = pages;
  // A work renamed while the pages were read can come twice; it shows once.
  const rows = useMemo(() => {
    const seen = new Set<number>();
    return (data?.pages ?? []).flatMap((page) => page.items).filter((row) => !seen.has(row.item.id) && !!seen.add(row.item.id));
  }, [data]);
  // Another search's works, kept until this one's come, are dimmed so the wait shows.
  const current = query === text.trim() && !isPlaceholderData;
  // Another search's works start at the top of the grid once they come, so its first works show rather than where the
  // last ones were scrolled to.
  const shownQuery = useRef(query);
  useEffect(() => {
    if (isPlaceholderData || shownQuery.current === query) return;
    shownQuery.current = query;
    if (gridRef.current) gridRef.current.scrollTop = 0;
  }, [isPlaceholderData, query]);
  return (
    <div className={pickerStyles.pickerBody}>
      <TextInput
        aria-label={t("lists.items.searchLibrary")}
        maxLength={LIBRARY_SEARCH_MAX_LENGTH}
        placeholder={t("lists.items.searchTitle")}
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
      />
      {isSuccess && !isPlaceholderData && !rows.length && <Notice>{query ? t("lists.items.noResults") : emptyLabel}</Notice>}
      {isPending ? <PosterGridSkeleton className={pickerStyles.pickerScroll} count={6} showAction slotClassName={pickerStyles.pickerSlot} /> : (
        // The grid takes focus for keyboard scrolling, so its later pages load even when every work shown is already added
        // and no card can take focus; Safari gives a scrolling box no focus of its own.
        <PosterGridFrame aria-busy={!current || undefined} ref={gridRef} aria-label={t("lists.items.libraryResults")} className={cx(pickerStyles.pickerScroll, pickerStyles.pickerResults)} role="region" tabIndex={0}>
          {rows.map(({ item }) => <MediaPickerItem
            added={added(item)}
            labels={labels}
            key={item.id}
            meta={[item.release_year, getCategoryLabel(t, item.classification.effective)].filter(Boolean).join(" · ")}
            pending={pendingKey === `media:${item.id}`}
            disabled={!!pendingKey}
            posterUrl={item.images.poster.url}
            title={item.title}
            onAdd={() => onAdd(item)}
          />)}
          <PickerPagesEnd loadingLabel={t("lists.items.loadingLibrary")} pages={pages} />
        </PosterGridFrame>
      )}
    </div>
  );
}

type PickerPages = Pick<UseInfiniteQueryResult, "error" | "fetchNextPage" | "hasNextPage" | "isError" | "isFetching" | "isFetchingNextPage" | "isFetchNextPageError" | "refetch">;

/**
 * A picker grid's last row, which reads the next page as it comes into the grid's view: the next page's spinner or a
 * failed read with its retry, which stops the pages until retried. Given `more`, the pages wait for its button instead.
 */
export function PickerPagesEnd({ loadingLabel, more, pages }: { loadingLabel: string; more?: string; pages: PickerPages }) {
  const t = useT();
  const endRef = useRef<HTMLDivElement | null>(null);
  const { error, fetchNextPage, hasNextPage, isError, isFetching, isFetchingNextPage, isFetchNextPageError, refetch } = pages;
  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasNextPage || isFetching || isError || more) return;
    // The grid scrolls inside the dialog, so the end is watched coming into the grid's view.
    const observer = new IntersectionObserver((entries) => {
      // A read again that started since this render finishes first, as the library screens' pages do.
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
    }, { root: end.parentElement, rootMargin: "240px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isError, isFetching, more]);
  return <>
    {isFetchingNextPage && <div className={pickerStyles.pickerStatus}><LoadingSpinner label={loadingLabel} /></div>}
    {more && hasNextPage && !isFetching && !isError && (
      <div className={pickerStyles.pickerStatus}>
        <ActionButton size="compact" onClick={() => void fetchNextPage({ cancelRefetch: false })}>{more}</ActionButton>
      </div>
    )}
    {isError && (
      <div className={pickerStyles.pickerStatus}>
        <Notice state="error">{error?.message}</Notice>
        <ActionButton size="compact" onClick={() => void (isFetchNextPageError ? fetchNextPage({ cancelRefetch: false }) : refetch())}>{t("app.retry")}</ActionButton>
      </div>
    )}
    <div aria-hidden="true" className={pickerStyles.pickerEnd} ref={endRef} />
  </>;
}

/** What adding means where a picker is shown: a work's add and already-added names, and the added mark. */
export type PickerLabels = { add: (title: string) => string; alreadyAdded: (title: string) => string; added: string };

/** A work to add: its poster, its details and the add button, or the mark that it is already added. */
export function MediaPickerItem({ added, disabled = false, labels, meta, onAdd, pending = false, posterUrl, title }: {
  added: boolean; disabled?: boolean; labels: PickerLabels; meta: string; onAdd: () => void; pending?: boolean; posterUrl: string; title: string;
}) {
  const t = useT();
  return (
    <PosterCardSlot className={pickerStyles.pickerSlot}>
      <PosterButton disabled={added || disabled} selected={added} title={title} label={added ? labels.alreadyAdded(title) : labels.add(title)} posterUrl={posterUrl} placeholder={t("lists.items.work")} onOpen={() => { if (!added && !disabled) onAdd(); }} />
      <PosterMetaRow><PosterSummary textOnly tooltip={meta}>{meta}</PosterSummary></PosterMetaRow>
      <SearchResultAction disabled={added || disabled} loading={pending} loadingLabel={t("lists.add.adding")} onClick={onAdd} size="compact" variant={added ? "secondary" : "primary"}>
        <FontAwesomeIcon icon={added ? faCheck : faPlus} /> {added ? labels.added : t("detail.catalog.add")}
      </SearchResultAction>
    </PosterCardSlot>
  );
}
