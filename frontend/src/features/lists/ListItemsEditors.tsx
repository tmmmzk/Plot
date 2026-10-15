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
import { SearchResultAction } from "../../components/search/SearchLayout";
import { ActionButton, IconButton, LoadingSpinner, Notice, PosterShelfSkeleton, SegmentedControl, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { getMediaTypeLabel, getProviderName, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryRecord } from "../../types/library";
import type { MediaListItem } from "../../types/lists";
import type { MediaType, SearchResponse, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";

export function AddListItemsDialog({
  current,
  error,
  library,
  loadingLibrary,
  onAddCatalog,
  onAddLibrary,
  onClose,
  pendingKey,
  preferences
}: {
  current: MediaListItem[];
  error?: string;
  library: LibraryRecord[];
  loadingLibrary: boolean;
  onAddCatalog: (result: SearchResult) => Promise<void>;
  onAddLibrary: (mediaId: number) => Promise<void>;
  onClose: () => void;
  pendingKey: string;
  preferences: UserPreferences;
}) {
  const [source, setSource] = useState<"library" | "search">("library");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [mediaType, setMediaType] = useState<MediaType | "">("");
  const currentMediaIds = useMemo(() => new Set(current.map((item) => item.id)), [current]);
  const currentProviderKeys = useMemo(() => new Set(current.map(workKey)), [current]);
  const normalizedLibraryQuery = libraryQuery.trim().toLocaleLowerCase();
  const filteredLibrary = library.filter((row) => !normalizedLibraryQuery || `${row.item.title} ${row.item.release_year ?? ""}`.toLocaleLowerCase().includes(normalizedLibraryQuery));
  const catalogQuery = useQuery({
    queryKey: queryKeys.lists.pickerSearch(searchTerm, mediaType, preferences.search_sources),
    queryFn: ({ signal }): Promise<SearchResponse> => searchMedia(searchTerm, mediaType, signal),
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
    <DialogFrame className={styles.itemsDialog} closeDisabled={!!pendingKey} onClose={onClose} title="작품 추가">
      <SegmentedControl ariaLabel="작품을 찾을 곳" className={styles.sourceControl} options={[{ label: "라이브러리", value: "library" }, { label: "전체 검색", value: "search" }]} value={source} onChange={setSource} />
      {source === "library" ? (
        <div className={styles.pickerBody}>
          <TextInput aria-label="라이브러리 작품 검색" autoFocus placeholder="제목 검색" value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} />
          {loadingLibrary ? <div className={cx(styles.pickerScroll, styles.pickerLoading)}><LoadingSpinner label="라이브러리를 불러오는 중입니다" /></div> : <>
            {!filteredLibrary.length && <Notice>{library.length ? "검색 결과가 없습니다" : "라이브러리에 작품이 없습니다. 전체 검색에서 작품을 찾아 추가할 수 있습니다."}</Notice>}
            <PosterGridFrame className={styles.pickerScroll}>
              {filteredLibrary.map(({ item }) => <MediaPickerItem
                added={currentMediaIds.has(item.id)}
                key={item.id}
                meta={[item.release_year, getMediaTypeLabel(item.classification.effective)].filter(Boolean).join(" · ")}
                pending={pendingKey === `media:${item.id}`}
                disabled={!!pendingKey}
                posterUrl={item.images.poster.url}
                title={item.title}
                onAdd={() => onAddLibrary(item.id)}
              />)}
            </PosterGridFrame>
          </>}
        </div>
      ) : (
        <div className={styles.pickerBody}>
          <TopSearchBar inline activeMediaType={mediaType} initialQuery={searchTerm} onSearch={(query, type) => { setSearchTerm(query); setMediaType(type); }} />
          {catalogQuery.error && <Notice state="error">{catalogQuery.error.message}</Notice>}
          {!searchTerm && <Notice>라이브러리에 없는 작품도 제목으로 검색해 추가할 수 있습니다.</Notice>}
          {!catalogQuery.isFetching && searchTerm && !catalogQuery.error && !results.length && <Notice>검색 결과가 없습니다</Notice>}
          {!!catalogQuery.data?.problems.length && <Notice state="warning">{catalogQuery.data.problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>}
          {catalogQuery.isFetching ? <div className={styles.pickerScroll}><PosterShelfSkeleton count={6} layout="grid" showAction /></div> : (
            <PosterGridFrame className={styles.pickerScroll}>
              {results.map((result) => {
                const key = workKey(result);
                return <MediaPickerItem
                  added={currentProviderKeys.has(key)}
                  key={key}
                  meta={[getMediaTypeLabel(result.classification?.automatic || result.media_type), result.release_year, getProviderName(result.source.provider)].filter(Boolean).join(" · ")}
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
      <DialogActions><ActionButton data-dialog-close disabled={!!pendingKey}>닫기</ActionButton></DialogActions>
    </DialogFrame>
  );
}

function MediaPickerItem({ added, disabled, meta, onAdd, pending, posterUrl, title }: {
  added: boolean; disabled: boolean; meta: string; onAdd: () => Promise<void>; pending: boolean; posterUrl: string; title: string;
}) {
  return (
    <PosterCardSlot className={styles.pickerSlot}>
      <PosterButton disabled={added || disabled} title={title} label={added ? `${title}: 이미 담긴 작품` : `${title} 리스트에 추가`} posterUrl={posterUrl} placeholder="작품" onOpen={() => { if (!added && !disabled) void onAdd().catch(() => undefined); }} />
      <PosterMetaRow><PosterSummary textOnly tooltip={meta}>{meta}</PosterSummary></PosterMetaRow>
      <SearchResultAction disabled={added || disabled} loading={pending} loadingLabel="추가 중" onClick={() => void onAdd().catch(() => undefined)} size="compact" variant={added ? "secondary" : "primary"}>
        <FontAwesomeIcon icon={added ? faCheck : faPlus} /> {added ? "담김" : "추가"}
      </SearchResultAction>
    </PosterCardSlot>
  );
}

function SortablePosterItem({ item, pending, onRemove }: { item: MediaListItem; pending: boolean; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: pending });
  return (
    <PosterCardSlot ref={setNodeRef} className={cx(styles.managePosterSlot, isDragging && styles.dragging)} style={{ transform: DndCss.Transform.toString(transform), transition }}>
      <PosterPresentation placeholder={getMediaTypeLabel(item.classification.effective)} posterUrl={item.images.poster.url} title={item.title} />
      <PosterMetaRow><PosterSummary textOnly tooltip={[getMediaTypeLabel(item.classification.effective), item.release_year].filter(Boolean).join(" · ")}>{[getMediaTypeLabel(item.classification.effective), item.release_year].filter(Boolean).join(" · ")}</PosterSummary></PosterMetaRow>
      <button {...attributes} {...listeners} aria-label={`${item.title} 순서 이동`} className={styles.managePosterDrag} disabled={pending} title="드래그하여 순서 변경" type="button" />
      <IconButton className={styles.manageRemove} disabled={pending} label={`${item.title} 빼기`} onClick={onRemove}><FontAwesomeIcon icon={faXmark} /></IconButton>
    </PosterCardSlot>
  );
}

export function ManageListItemsEditor({ error, initial, onCancel, onSave, pending }: {
  error?: string; initial: MediaListItem[]; onCancel: () => void; onSave: (mediaIds: number[]) => void; pending: boolean;
}) {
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
      <div className="settingsSectionHeading"><h2>작품 관리</h2><div className="artworkEditorActions">
        <ActionButton disabled={pending} onClick={onCancel}>취소</ActionButton>
        <ActionButton disabled={!changed} loading={pending} loadingLabel="저장 중" onClick={() => onSave(items.map((item) => item.id))} variant="primary">저장</ActionButton>
      </div></div>
      {!items.length && <Notice>리스트에 담긴 작품이 없습니다.</Notice>}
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
