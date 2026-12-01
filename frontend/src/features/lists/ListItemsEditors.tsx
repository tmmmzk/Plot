import { useT } from "../../i18n";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";
import { arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { searchMedia } from "../../api/catalog";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { TopSearchBar } from "../../components/layout/AppChrome";
import { PosterGridFrame, PosterCardSlot, PosterMetaRow, PosterPresentation, PosterSummary } from "../../components/poster/PosterLayout";
import { PosterPickerItem } from "../../components/poster/PosterPickerItem";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { ActionButton, ButtonRow, IconButton, Notice, SegmentedControl } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { catalogCategory, getCategoryLabel, getProviderName } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaListItem } from "../../types/lists";
import type { MediaCategory, SearchResponse, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";
import { LibraryWorkPicker, PickerPagesEnd } from "../library/LibraryWorkPicker";
import { useLatestCallback } from "../../lib/useLatestCallback";
import pickerStyles from "../library/picker.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";
import { searchProblemsText } from "../../lib/searchProblems";
import { type ListItemChange, listItemKeys, listWorkKey } from "./listMembership";

/**
 * Works to put in a list or take back out, from the library or a search. Each pick shows at once and is saved behind
 * it; a failed save is told, and the reading of the list then puts the card back. A work goes by its provider identity
 * on both tabs, so a pick still being saved shows on either.
 */
export function AddListItemsDialog({
  current,
  onChange,
  onClose,
  picks,
  preferences
}: {
  current: MediaListItem[];
  onChange: (change: ListItemChange) => void;
  onClose: () => void;
  /** Changes still being saved, by `listWorkKey`, and whether each puts the work in. */
  picks: ReadonlyMap<string, boolean>;
  preferences: UserPreferences;
}) {
  const t = useT();
  const [source, setSource] = useState<"library" | "search">("library");
  // The library search stays while the other tab is shown, as the catalog search does.
  const [libraryText, setLibraryText] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [category, setCategory] = useState<MediaCategory | "">("");
  const pickLabel = (title: string) => t("lists.items.addTitle", { title });
  const saved = useMemo(() => listItemKeys(current), [current]);
  const isPicked = (key: string) => picks.get(key) ?? saved.has(key);
  // The search reads on page by page as the end of its grid comes into view, as the library tab does.
  const catalogQuery = useInfiniteQuery({
    queryKey: queryKeys.lists.pickerSearch(searchTerm, category, preferences.search_sources),
    queryFn: ({ pageParam, signal }): Promise<SearchResponse> => searchMedia(searchTerm, category, signal, pageParam),
    initialPageParam: 1,
    getNextPageParam: (page) => page.pagination.has_next ? page.pagination.page + 1 : undefined,
    enabled: source === "search" && !!searchTerm,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });
  const pages = catalogQuery.data?.pages ?? [];
  // A work can come on more than one page or from more than one provider; it shows once.
  const seen = new Set<string>();
  const results: SearchResult[] = [];
  let lastPageAdded = 0;
  for (const page of pages) {
    lastPageAdded = 0;
    for (const result of page.results) {
      const key = listWorkKey(result);
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(result);
      lastPageAdded += 1;
    }
  }
  // A page that adds no works, such as one whose works are all of another category, stops the reading on until more is
  // asked for, so a search with few matches does not read through every page by itself.
  const paused = pages.length > 0 && lastPageAdded === 0;
  // A search result goes back out by its provider identity, as it has no library ID.
  const toggleResult = useLatestCallback((result: SearchResult, picked: boolean) => {
    onChange(picked ? { kind: "catalog", result } : { kind: "remove", work: result });
  });
  // Each provider that left results out of any page read so far, once.
  const problems = pages.flatMap((page) => page.problems)
    .filter((problem, index, all) => all.findIndex((other) => other.provider_key === problem.provider_key) === index);

  return (
    <DialogFrame className={pickerStyles.pickerDialog} onClose={onClose} title={t("lists.items.add")}>
      <SegmentedControl ariaLabel={t("lists.items.source")} className={styles.sourceControl} options={[{ label: t("lists.items.library"), value: "library" }, { label: t("lists.items.searchAll"), value: "search" }]} value={source} onChange={setSource} />
      {source === "library" ? (
        <LibraryWorkPicker
          emptyLabel={t("lists.items.emptyLibrary")}
          isPicked={(work) => isPicked(listWorkKey(work))}
          locale={preferences.locale}
          onTextChange={setLibraryText}
          onToggle={(work, picked) => onChange(picked ? { kind: "library", work } : { kind: "remove", work })}
          pickLabel={pickLabel}
          text={libraryText}
        />
      ) : (
        <div className={pickerStyles.pickerBody}>
          <TopSearchBar inline activeCategory={category} initialQuery={searchTerm} onSearch={(query, type) => { setSearchTerm(query); setCategory(type); }} />
          {!searchTerm && <Notice>{t("lists.items.searchHint")}</Notice>}
          {catalogQuery.isSuccess && !results.length && !problems.length && (
            <Notice>{catalogQuery.hasNextPage ? t("lists.items.noMatchesYet") : t("lists.items.noResults")}</Notice>
          )}
          {/* A provider that left results out is asked again for every page read so far, as the search screen does. */}
          {!!problems.length && (
            <Notice state="warning">{searchProblemsText(t, problems)}
              <ActionButton size="compact" onClick={() => void catalogQuery.refetch()} disabled={catalogQuery.isFetching}>{t("app.retry")}</ActionButton>
            </Notice>
          )}
          {catalogQuery.isLoading ? <PosterGridSkeleton className={pickerStyles.pickerScroll} count={6} slotClassName={pickerStyles.pickerSlot} /> : !!searchTerm && (
            // The grid takes focus for keyboard scrolling, so its later pages load from the keyboard too.
            // Another search starts a grid of its own, at the top, rather than where the last one was scrolled to.
            <PosterGridFrame aria-label={t("lists.items.searchResults")} className={pickerStyles.pickerScroll} key={JSON.stringify([searchTerm, category])} role="region" tabIndex={0}>
              {results.map((result) => {
                const key = listWorkKey(result);
                return <PosterPickerItem
                  className={pickerStyles.pickerSlot}
                  key={key}
                  label={pickLabel(result.title)}
                  meta={[getCategoryLabel(t, catalogCategory(result)), result.release_year, getProviderName(t, result.source.provider)].filter(Boolean).join(" · ")}
                  onToggle={toggleResult}
                  placeholder={t("lists.items.work")}
                  posterUrl={result.images.poster.url}
                  selected={isPicked(key)}
                  title={result.title}
                  value={result}
                />;
              })}
              <PickerPagesEnd loadingLabel={t("common.searchSkeleton.loading")} more={paused ? t("lists.items.searchMore") : undefined} pages={catalogQuery} />
            </PosterGridFrame>
          )}
        </div>
      )}
      <DialogActions><ActionButton data-dialog-close>{t("common.dialogFrame.close")}</ActionButton></DialogActions>
    </DialogFrame>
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

export function ManageListItemsEditor({ error, initial, onCancel, onReload, onSave, pending }: {
  error?: string; initial: MediaListItem[]; onCancel: () => void;
  /** Once a save is refused for the list having changed: reads it again to edit as it now is. */
  onReload?: () => Promise<MediaListItem[]>;
  onSave: (mediaIds: number[], baseMediaIds: number[]) => void; pending: boolean;
}) {
  const t = useT();
  // The list as editing began, which the save names: a list changed since, here or elsewhere, is refused rather than
  // overwritten, and a reading of it in the meantime leaves this and the draft as they are.
  const [base, setBase] = useState(initial);
  const [items, setItems] = useState(initial);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string>();
  // Nothing is edited while the list is read again, as what it reads replaces the draft.
  const busy = pending || reloading;
  const changed = items.length !== base.length || items.some((item, index) => item.id !== base[index]?.id);
  const reload = async () => {
    if (!onReload) return;
    setReloading(true);
    setReloadError(undefined);
    try {
      const current = await onReload();
      setBase(current);
      setItems(current);
    } catch (failure) {
      setReloadError(failure instanceof Error && failure.message ? failure.message : t("lists.screen.loadFailed"));
    } finally {
      setReloading(false);
    }
  };
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (busy || !over || active.id === over.id) return;
    setItems((current) => {
      const source = current.findIndex((item) => item.id === active.id);
      const target = current.findIndex((item) => item.id === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };
  return (
    <div className={styles.manageInline}>
      <div className={styles.sectionHeading}><h2>{t("lists.items.manage")}</h2><ButtonRow>
        <ActionButton disabled={busy} onClick={onCancel}>{t("common.dialogConfirm.cancel")}</ActionButton>
        <ActionButton disabled={!changed || reloading} loading={pending} loadingLabel={t("common.artworkFocusStage.saving")} onClick={() => onSave(items.map((item) => item.id), base.map((item) => item.id))} variant="primary">{t("common.artworkFocusStage.save")}</ActionButton>
      </ButtonRow></div>
      {!items.length && <Notice>{t("lists.items.empty")}</Notice>}
      <DndContext collisionDetection={closestCenter} modifiers={[restrictToWindowEdges]} sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
          <PosterGridFrame role="list">
            {items.map((item) => <SortablePosterItem key={item.id} item={item} pending={busy} onRemove={() => setItems((current) => current.filter((currentItem) => currentItem.id !== item.id))} />)}
          </PosterGridFrame>
        </SortableContext>
      </DndContext>
      {error && <Notice state="error">{error}</Notice>}
      {reloadError && <Notice state="error">{reloadError}</Notice>}
      {onReload && <ActionButton loading={reloading} onClick={() => void reload()}>{t("lists.items.reload")}</ActionButton>}
    </div>
  );
}
