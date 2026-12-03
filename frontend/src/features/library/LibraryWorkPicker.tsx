import { useT } from "../../i18n";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import { getLibraryWorksPage, LIBRARY_SEARCH_MAX_LENGTH } from "../../api/library";
import { PosterGridFrame } from "../../components/poster/PosterLayout";
import { PosterPickerItem } from "../../components/poster/PosterPickerItem";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { Notice, PagesEnd, TextInput } from "../../components/ui";
import { cx } from "../../lib/cx";
import { getCategoryLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { useSearchQuery } from "../../lib/searchQuery";
import { useLatestCallback } from "../../lib/useLatestCallback";
import type { LibraryPage } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import pickerStyles from "./picker.module.css";

type LibraryWork = LibraryPage["items"][number]["item"];

/**
 * The library's works by title, searched and read page by page as the end of the grid comes into view, each picked or
 * let go with a click on its poster: what a dialog picking library works shows. They are dropped once the picker is
 * gone, so another opening reads the library as it is then. A failed read stops the pages until retried.
 */
export function LibraryWorkPicker({ emptyLabel, isPicked, language, onTextChange, onToggle, pickLabel, text }: {
  emptyLabel: string; isPicked: (work: LibraryWork) => boolean; language: UserPreferences["language"]; onTextChange: (text: string) => void;
  onToggle: (work: LibraryWork, picked: boolean) => void;
  /** A work's poster name, which says what picking it does. */
  pickLabel: (title: string) => string; text: string;
}) {
  const t = useT();
  const query = useSearchQuery(text);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const pages = useInfiniteQuery({
    queryKey: queryKeys.library.works(query, language),
    queryFn: ({ pageParam, signal }) => getLibraryWorksPage(query, language, pageParam, signal),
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
  const toggle = useLatestCallback(onToggle);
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
      {isPending ? <PosterGridSkeleton className={pickerStyles.pickerScroll} count={6} slotClassName={pickerStyles.pickerSlot} /> : (
        // The grid takes focus for keyboard scrolling, so its later pages load from the keyboard too; Safari gives a
        // scrolling box no focus of its own.
        <PosterGridFrame aria-busy={!current || undefined} ref={gridRef} aria-label={t("lists.items.libraryResults")} className={cx(pickerStyles.pickerScroll, pickerStyles.pickerResults)} role="region" tabIndex={0}>
          {rows.map(({ item }) => <PosterPickerItem
            className={pickerStyles.pickerSlot}
            key={item.id}
            label={pickLabel(item.title)}
            meta={[item.release_year, getCategoryLabel(t, item.classification.effective)].filter(Boolean).join(" · ")}
            onToggle={toggle}
            placeholder={t("lists.items.work")}
            posterUrl={item.images.poster.url}
            selected={isPicked(item)}
            title={item.title}
            value={item}
          />)}
          <PagesEnd loadingLabel={t("lists.items.loadingLibrary")} pages={pages} />
        </PosterGridFrame>
      )}
    </div>
  );
}
