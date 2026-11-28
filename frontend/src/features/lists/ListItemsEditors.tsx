import { useT } from "../../i18n";
import { faCheck, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";
import { arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { searchMedia } from "../../api/catalog";
import { getLibraryWorksPage, LIBRARY_SEARCH_MAX_LENGTH } from "../../api/library";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { TopSearchBar } from "../../components/layout/AppChrome";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterGridFrame, PosterCardSlot, PosterMetaRow, PosterPresentation, PosterSummary } from "../../components/poster/PosterLayout";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { SearchResultAction } from "../../components/search/SearchLayout";
import { ActionButton, ButtonRow, IconButton, LoadingSpinner, Notice, SegmentedControl, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { catalogCategory, getCategoryLabel, getProviderName, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaListItem } from "../../types/lists";
import type { MediaCategory, SearchResponse, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";
import { searchProblemsText } from "../../lib/searchProblems";
import { useSearchQuery } from "../../lib/searchQuery";

export function AddListItemsDialog({
  current,
  error,
  onAddCatalog,
  onAddLibrary,
  onClose,
  pendingKey,
  preferences
}: {
  current: MediaListItem[];
  error?: string;
  onAddCatalog: (result: SearchResult) => Promise<void>;
  onAddLibrary: (mediaId: number) => Promise<void>;
  onClose: () => void;
  pendingKey: string;
  preferences: UserPreferences;
}) {
  const t = useT();
  const [source, setSource] = useState<"library" | "search">("library");
  // The library search stays while the other tab is shown, as the catalog search does.
  const [libraryText, setLibraryText] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [category, setCategory] = useState<MediaCategory | "">("");
  const currentMediaIds = useMemo(() => new Set(current.map((item) => item.id)), [current]);
  const currentProviderKeys = useMemo(() => new Set(current.map(workKey)), [current]);
  const catalogQuery = useQuery({
    queryKey: queryKeys.lists.pickerSearch(searchTerm, category, preferences.search_sources),
    queryFn: ({ signal }): Promise<SearchResponse> => searchMedia(searchTerm, category, signal),
    enabled: source === "search" && !!searchTerm,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });
  const seen = new Set<string>();
  const results = (catalogQuery.data?.results ?? []).filter((result) => {
    const key = workKey(result);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return (
    <DialogFrame className={styles.itemsDialog} closeDisabled={!!pendingKey} onClose={onClose} title={t("lists.items.add")}>
      <SegmentedControl ariaLabel={t("lists.items.source")} className={styles.sourceControl} options={[{ label: t("lists.items.library"), value: "library" }, { label: t("lists.items.searchAll"), value: "search" }]} value={source} onChange={setSource} />
      {source === "library" ? (
        <LibraryWorks added={currentMediaIds} locale={preferences.locale} onAdd={onAddLibrary} onTextChange={setLibraryText} pendingKey={pendingKey} text={libraryText} />
      ) : (
        <div className={styles.pickerBody}>
          <TopSearchBar inline activeCategory={category} initialQuery={searchTerm} onSearch={(query, type) => { setSearchTerm(query); setCategory(type); }} />
          {catalogQuery.error && <Notice state="error">{catalogQuery.error.message}</Notice>}
          {!searchTerm && <Notice>{t("lists.items.searchHint")}</Notice>}
          {!catalogQuery.isLoading && searchTerm && !catalogQuery.error && !results.length && <Notice>{t("lists.items.noResults")}</Notice>}
          {!!catalogQuery.data?.problems.length && <Notice state="warning">{searchProblemsText(t, catalogQuery.data.problems)}</Notice>}
          {catalogQuery.isLoading ? <PosterGridSkeleton className={styles.pickerScroll} count={6} showAction slotClassName={styles.pickerSlot} /> : (
            <PosterGridFrame className={styles.pickerScroll}>
              {results.map((result) => {
                const key = workKey(result);
                return <MediaPickerItem
                  added={currentProviderKeys.has(key)}
                  key={key}
                  meta={[getCategoryLabel(t, catalogCategory(result)), result.release_year, getProviderName(t, result.source.provider)].filter(Boolean).join(" · ")}
                  pending={pendingKey === `catalog:${key}`}
                  disabled={!!pendingKey}
                  posterUrl={result.images.poster.url}
                  title={result.title}
                  onAdd={() => onAddCatalog(result)}
                />;
              })}
            </PosterGridFrame>
          )}
        </div>
      )}
      {error && <Notice className={styles.dialogNotice} state="error">{error}</Notice>}
      <DialogActions><ActionButton data-dialog-close disabled={!!pendingKey}>{t("common.dialogFrame.close")}</ActionButton></DialogActions>
    </DialogFrame>
  );
}

/**
 * The library's works by title, searched and read page by page as the end of the grid comes into view. They are
 * dropped once the tab or the dialog is gone, so another opening reads the library as it is then. A failed read stops
 * the pages until retried.
 */
function LibraryWorks({ added, locale, onAdd, onTextChange, pendingKey, text }: {
  added: Set<number>; locale: UserPreferences["locale"]; onAdd: (mediaId: number) => Promise<void>;
  onTextChange: (text: string) => void; pendingKey: string; text: string;
}) {
  const t = useT();
  const [composing, setComposing] = useState(false);
  const query = useSearchQuery(text, composing);
  const endRef = useRef<HTMLDivElement | null>(null);
  const pages = useInfiniteQuery({
    queryKey: queryKeys.library.works(query, locale),
    queryFn: ({ pageParam, signal }) => getLibraryWorksPage(query, locale, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    // Another search keeps the works shown until its own arrive.
    placeholderData: keepPreviousData,
    gcTime: 0
  });
  const { data, error, fetchNextPage, hasNextPage, isError, isFetching, isFetchingNextPage, isFetchNextPageError, isPending, isPlaceholderData, isSuccess, refetch } = pages;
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
    const grid = endRef.current?.parentElement;
    if (grid) grid.scrollTop = 0;
  }, [isPlaceholderData, query]);
  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasNextPage || isFetching || isError) return;
    // The grid scrolls inside the dialog, so the end is watched coming into the grid's view.
    const observer = new IntersectionObserver((entries) => {
      // A read again that started since this render finishes first, as the library screens' pages do.
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
    }, { root: end.parentElement, rootMargin: "240px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isError, isFetching]);
  return (
    <div className={styles.pickerBody}>
      <TextInput
        aria-label={t("lists.items.searchLibrary")}
        maxLength={LIBRARY_SEARCH_MAX_LENGTH}
        placeholder={t("lists.items.searchTitle")}
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        onCompositionEnd={() => setComposing(false)}
        onCompositionStart={() => setComposing(true)}
      />
      {isSuccess && !isPlaceholderData && !rows.length && <Notice>{query ? t("lists.items.noResults") : t("lists.items.emptyLibrary")}</Notice>}
      {isPending ? <PosterGridSkeleton className={styles.pickerScroll} count={6} showAction slotClassName={styles.pickerSlot} /> : (
        // The grid takes focus for keyboard scrolling, so its later pages load even when every work shown is already added
        // and no card can take focus; Safari gives a scrolling box no focus of its own.
        <PosterGridFrame aria-busy={!current || undefined} aria-label={t("lists.items.libraryResults")} className={cx(styles.pickerScroll, styles.pickerResults)} role="region" tabIndex={0}>
          {rows.map(({ item }) => <MediaPickerItem
            added={added.has(item.id)}
            key={item.id}
            meta={[item.release_year, getCategoryLabel(t, item.classification.effective)].filter(Boolean).join(" · ")}
            pending={pendingKey === `media:${item.id}`}
            disabled={!!pendingKey}
            posterUrl={item.images.poster.url}
            title={item.title}
            onAdd={() => onAdd(item.id)}
          />)}
          {isFetchingNextPage && <div className={styles.pickerStatus}><LoadingSpinner label={t("lists.items.loadingLibrary")} /></div>}
          {isError && (
            <div className={styles.pickerStatus}>
              <Notice state="error">{error.message}</Notice>
              <ActionButton size="compact" onClick={() => void (isFetchNextPageError ? fetchNextPage({ cancelRefetch: false }) : refetch())}>{t("app.retry")}</ActionButton>
            </div>
          )}
          <div aria-hidden="true" className={styles.pickerEnd} ref={endRef} />
        </PosterGridFrame>
      )}
    </div>
  );
}

function MediaPickerItem({ added, disabled, meta, onAdd, pending, posterUrl, title }: {
  added: boolean; disabled: boolean; meta: string; onAdd: () => Promise<void>; pending: boolean; posterUrl: string; title: string;
}) {
  const t = useT();
  return (
    <PosterCardSlot className={styles.pickerSlot}>
      <PosterButton disabled={added || disabled} selected={added} title={title} label={added ? t("lists.items.alreadyAdded", { title }) : t("lists.items.addTitle", { title })} posterUrl={posterUrl} placeholder={t("lists.items.work")} onOpen={() => { if (!added && !disabled) void onAdd().catch(() => undefined); }} />
      <PosterMetaRow><PosterSummary textOnly tooltip={meta}>{meta}</PosterSummary></PosterMetaRow>
      <SearchResultAction disabled={added || disabled} loading={pending} loadingLabel={t("lists.add.adding")} onClick={() => void onAdd().catch(() => undefined)} size="compact" variant={added ? "secondary" : "primary"}>
        <FontAwesomeIcon icon={added ? faCheck : faPlus} /> {added ? t("lists.items.added") : t("detail.catalog.add")}
      </SearchResultAction>
    </PosterCardSlot>
  );
}

function SortablePosterItem({ item, pending, onRemove }: { item: MediaListItem; pending: boolean; onRemove: () => void }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: pending });
  return (
    <PosterCardSlot ref={setNodeRef} className={cx(styles.managePosterSlot, isDragging && styles.dragging)} style={{ transform: DndCss.Transform.toString(transform), transition }}>
      <PosterPresentation placeholder={getCategoryLabel(t, item.classification.effective)} posterUrl={item.images.poster.url} title={item.title} />
      <PosterMetaRow><PosterSummary textOnly tooltip={[getCategoryLabel(t, item.classification.effective), item.release_year].filter(Boolean).join(" · ")}>{[getCategoryLabel(t, item.classification.effective), item.release_year].filter(Boolean).join(" · ")}</PosterSummary></PosterMetaRow>
      <button {...attributes} {...listeners} aria-label={t("lists.items.move", { title: item.title })} className={styles.managePosterDrag} disabled={pending} title={t("lists.items.drag")} type="button" />
      <IconButton className={styles.manageRemove} disabled={pending} label={t("lists.items.remove", { title: item.title })} onClick={onRemove}><FontAwesomeIcon icon={faXmark} /></IconButton>
    </PosterCardSlot>
  );
}

export function ManageListItemsEditor({ error, initial, onCancel, onSave, pending }: {
  error?: string; initial: MediaListItem[]; onCancel: () => void; onSave: (mediaIds: number[]) => void; pending: boolean;
}) {
  const t = useT();
  const [items, setItems] = useState(initial);
  const changed = items.length !== initial.length || items.some((item, index) => item.id !== initial[index]?.id);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (pending || !over || active.id === over.id) return;
    setItems((current) => {
      const source = current.findIndex((item) => item.id === active.id);
      const target = current.findIndex((item) => item.id === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };
  return (
    <div className={styles.manageInline}>
      <div className={styles.sectionHeading}><h2>{t("lists.items.manage")}</h2><ButtonRow>
        <ActionButton disabled={pending} onClick={onCancel}>{t("common.dialogConfirm.cancel")}</ActionButton>
        <ActionButton disabled={!changed} loading={pending} loadingLabel={t("common.artworkFocusStage.saving")} onClick={() => onSave(items.map((item) => item.id))} variant="primary">{t("common.artworkFocusStage.save")}</ActionButton>
      </ButtonRow></div>
      {!items.length && <Notice>{t("lists.items.empty")}</Notice>}
      <DndContext collisionDetection={closestCenter} modifiers={[restrictToWindowEdges]} sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
          <PosterGridFrame role="list">
            {items.map((item) => <SortablePosterItem key={item.id} item={item} pending={pending} onRemove={() => setItems((current) => current.filter((currentItem) => currentItem.id !== item.id))} />)}
          </PosterGridFrame>
        </SortableContext>
      </DndContext>
      {error && <Notice state="error">{error}</Notice>}
    </div>
  );
}
