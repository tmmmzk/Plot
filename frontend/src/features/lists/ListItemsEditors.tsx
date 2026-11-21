import { useT } from "../../i18n";
import { faCheck, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";
import { arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { searchMedia } from "../../api/catalog";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { TopSearchBar } from "../../components/layout/AppChrome";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterGridFrame, PosterCardSlot, PosterMetaRow, PosterPresentation, PosterSummary } from "../../components/poster/PosterLayout";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { SearchResultAction } from "../../components/search/SearchLayout";
import { ActionButton, ButtonRow, IconButton, Notice, SegmentedControl, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { catalogCategory, getCategoryLabel, getProviderName, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryRecord } from "../../types/library";
import type { MediaListItem } from "../../types/lists";
import type { MediaCategory, SearchResponse, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";
import { searchProblemsText } from "../../lib/searchProblems";

export function AddListItemsDialog({
  current,
  error,
  library,
  onAddCatalog,
  onAddLibrary,
  onClose,
  pendingKey,
  preferences
}: {
  current: MediaListItem[];
  error?: string;
  library: LibraryRecord[];
  onAddCatalog: (result: SearchResult) => Promise<void>;
  onAddLibrary: (mediaId: number) => Promise<void>;
  onClose: () => void;
  pendingKey: string;
  preferences: UserPreferences;
}) {
  const t = useT();
  const [source, setSource] = useState<"library" | "search">("library");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [category, setCategory] = useState<MediaCategory | "">("");
  const currentMediaIds = useMemo(() => new Set(current.map((item) => item.id)), [current]);
  const currentProviderKeys = useMemo(() => new Set(current.map(workKey)), [current]);
  const normalizedLibraryQuery = libraryQuery.trim().toLocaleLowerCase();
  const filteredLibrary = library.filter((row) => !normalizedLibraryQuery || `${row.item.title} ${row.item.release_year ?? ""}`.toLocaleLowerCase().includes(normalizedLibraryQuery));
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
        <div className={styles.pickerBody}>
          <TextInput aria-label={t("lists.items.searchLibrary")} placeholder={t("lists.items.searchTitle")} value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} />
          {!filteredLibrary.length && <Notice>{library.length ? t("lists.items.noResults") : t("lists.items.emptyLibrary")}</Notice>}
          <PosterGridFrame className={styles.pickerScroll}>
            {filteredLibrary.map(({ item }) => <MediaPickerItem
              added={currentMediaIds.has(item.id)}
              key={item.id}
              meta={[item.release_year, getCategoryLabel(t, item.classification.effective)].filter(Boolean).join(" · ")}
              pending={pendingKey === `media:${item.id}`}
              disabled={!!pendingKey}
              posterUrl={item.images.poster.url}
              title={item.title}
              onAdd={() => onAddLibrary(item.id)}
            />)}
          </PosterGridFrame>
        </div>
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
