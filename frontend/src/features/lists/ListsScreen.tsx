import {
  faArrowLeft,
  faCheck,
  faListCheck,
  faPen,
  faShareNodes,
  faPlus,
  faTrashCan,
  faXmark
} from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";

import {
  addCatalogMediaToList,
  addLibraryMediaToList,
  createMediaList,
  deleteMediaList,
  deleteMediaListCover,
  getMediaList,
  listMediaLists,
  saveMediaListItems,
  searchMedia,
  updateMediaList,
  updateMediaListCoverFocus,
  uploadMediaListCover
} from "../../api";
import { ArtworkOption } from "../../components/artwork/ArtworkOption";
import { ArtworkFocusStage } from "../../components/artwork/ArtworkFocusStage";
import { ListShareDialog } from "./ListShareDialog";
import { TopSearchBar } from "../../components/layout/AppChrome";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { PosterButton } from "../../components/poster/PosterCards";
import { ActionButton, FormField, IconButton, LoadingSpinner, Notice, OverflowText, PageHeading, PosterShelfSkeleton, SegmentedControl } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { artworkFocusCoordinate, artworkSelectionError, defaultArtworkFocus, type ArtworkFocus } from "../../lib/artwork";
import { getMediaTypeLabel } from "../../lib/media";
import { cacheMediaList, invalidateListMemberships } from "../../lib/listCache";
import { queryKeys } from "../../lib/queryKeys";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import type {
  LibrarySummary,
  MediaList,
  MediaListItem,
  MediaListSummary,
  MediaListWrite,
  MediaType,
  SearchResult,
  SearchResponse,
  UserPreferences
} from "../../types";


type ListCoverUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File; focus: ArtworkFocus }
  | { kind: "focus"; focus: ArtworkFocus };

type ListCoverFocusTarget = { file?: File; imageUrl?: string; initialFocus: ArtworkFocus };
type ListSaveStep = "details" | "cover";


export function ListsScreen({
  library,
  listId,
  loadingLibrary,
  onNavigate,
  onOpenCatalog,
  onOpenDetail,
  preferences
}: {
  library: LibrarySummary[];
  listId?: number;
  loadingLibrary: boolean;
  onNavigate: (listId?: number) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editorTarget, setEditorTarget] = useState<"new" | MediaList | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MediaList | null>(null);
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [partialListSave, setPartialListSave] = useState<{ id: number; value: MediaList; payload: MediaListWrite }>();
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const detailQuery = useQuery({
    queryKey: queryKeys.lists.detail(listId),
    queryFn: ({ signal }) => getMediaList(listId!, signal),
    enabled: listId !== undefined
  });
  const lists = listsQuery.data ?? [];
  const selectedList = detailQuery.data;

  const applyUpdated = (updated: MediaList, moveToFront = true) => {
    cacheMediaList(queryClient, updated, moveToFront);
  };
  const createMutation = useMutation({ mutationFn: createMediaList });
  const updateMutation = useMutation({
    mutationFn: async ({ cover, id, payload }: { cover: ListCoverUpdate; id: number; payload: MediaListWrite }) => {
      const canResume = partialListSave?.id === id
        && partialListSave.payload.title === payload.title
        && partialListSave.payload.description === payload.description;
      const initial = canResume
        ? partialListSave.value
        : queryClient.getQueryData<MediaList>(queryKeys.lists.detail(id)) ?? editorTarget as MediaList;
      const steps: SaveStep<MediaList, ListSaveStep>[] = [];
      if (!canResume) steps.push({ key: "details", run: () => updateMediaList(id, payload) });
      if (cover.kind === "replace") steps.push({ key: "cover", run: () => uploadMediaListCover(id, cover.file, cover.focus) });
      if (cover.kind === "focus") steps.push({ key: "cover", run: () => updateMediaListCoverFocus(id, cover.focus) });
      if (cover.kind === "remove") steps.push({ key: "cover", run: () => deleteMediaListCover(id) });
      return runOrderedSave(initial, steps);
    },
    onSuccess: () => setPartialListSave(undefined),
    onError: (error, variables) => {
      if (error instanceof PartialSaveError && error.completedSteps.includes("details")) {
        cacheMediaList(queryClient, error.savedValue, false);
        setPartialListSave({ id: variables.id, value: error.savedValue, payload: variables.payload });
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.lists.detail(variables.id) });
    }
  });
  const deleteMutation = useMutation({ mutationFn: deleteMediaList });
  const addLibraryMutation = useMutation({
    mutationFn: ({ targetListId, mediaId }: { targetListId: number; mediaId: number }) => addLibraryMediaToList(targetListId, mediaId),
    onSuccess: (updated) => {
      applyUpdated(updated);
      void invalidateListMemberships(queryClient);
      showToast("리스트에 추가했습니다");
    }
  });
  const addCatalogMutation = useMutation({
    mutationFn: ({ targetListId, result }: { targetListId: number; result: SearchResult }) => addCatalogMediaToList(targetListId, result),
    onSuccess: (updated) => {
      applyUpdated(updated);
      void invalidateListMemberships(queryClient);
      showToast("리스트에 추가했습니다");
    }
  });
  const manageMutation = useMutation({
    mutationFn: ({ targetListId, mediaIds }: { targetListId: number; mediaIds: number[] }) => saveMediaListItems(targetListId, mediaIds),
    onSuccess: (updated) => {
      applyUpdated(updated);
      void invalidateListMemberships(queryClient);
      setManaging(false);
      showToast("작품 목록을 저장했습니다");
    }
  });
  const closeEditor = () => {
    const created = editorTarget === "new" ? createMutation.data : undefined;
    const updated = editorTarget && editorTarget !== "new" ? updateMutation.data?.value : undefined;
    setEditorTarget(null);
    setPartialListSave(undefined);
    createMutation.reset();
    updateMutation.reset();
    if (created) {
      applyUpdated(created);
      showToast("리스트를 만들었습니다");
      onNavigate(created.id);
    } else if (updated) {
      applyUpdated(updated);
      showToast("리스트를 수정했습니다");
    }
  };
  const closeDelete = () => {
    const deletedId = deleteMutation.isSuccess ? deleteMutation.variables : undefined;
    setDeleteTarget(null);
    deleteMutation.reset();
    if (deletedId === undefined) return;
    queryClient.setQueryData<MediaListSummary[]>(queryKeys.lists.all, (current) => current?.filter((item) => item.id !== deletedId));
    queryClient.removeQueries({ exact: true, queryKey: queryKeys.lists.detail(deletedId) });
    showToast("리스트를 삭제했습니다");
    onNavigate();
  };

  if (listId ? detailQuery.isPending : listsQuery.isPending) {
    return <div className="screenCodeLoading"><LoadingSpinner label="리스트를 불러오는 중입니다" /></div>;
  }

  if (listId && !selectedList) {
    return (
      <section className="pageScreen">
        <PageHeading title={detailQuery.error ? "리스트를 불러오지 못했습니다" : "리스트를 찾지 못했습니다"} />
        {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
        {detailQuery.error && <ActionButton onClick={() => void detailQuery.refetch()}>다시 시도</ActionButton>}
        <ActionButton onClick={() => onNavigate()}><FontAwesomeIcon icon={faArrowLeft} /> 리스트로 돌아가기</ActionButton>
      </section>
    );
  }

  return (
    <section className="pageScreen">
      {selectedList ? (
        <>
          <div className="artworkEditorActions">
            <ActionButton onClick={() => onNavigate()}><FontAwesomeIcon icon={faArrowLeft} /> 모든 리스트</ActionButton>
          </div>
          <PageHeading title={selectedList.title} subtitle={selectedList.description || undefined} />
          <div className="artworkEditorActions">
            <ActionButton onClick={() => setSharing(true)}><FontAwesomeIcon icon={faShareNodes} /> 공유</ActionButton>
            <ActionButton onClick={() => { updateMutation.reset(); setPartialListSave(undefined); setEditorTarget(selectedList); }}><FontAwesomeIcon icon={faPen} /> 수정</ActionButton>
            <ActionButton variant="danger" onClick={() => { deleteMutation.reset(); setDeleteTarget(selectedList); }}><FontAwesomeIcon icon={faTrashCan} /> 삭제</ActionButton>
          </div>
          <section className="detailSection">
            {managing ? (
              <ManageListItemsEditor
                error={manageMutation.error?.message}
                initial={selectedList.items}
                pending={manageMutation.isPending}
                onCancel={() => { setManaging(false); manageMutation.reset(); }}
                onSave={(mediaIds) => manageMutation.mutate({ targetListId: selectedList.id, mediaIds })}
              />
            ) : (
              <>
                <div className="settingsSectionHeading">
                  <h2>작품</h2>
                  <div className="artworkEditorActions">
                    <ActionButton variant="primary" onClick={() => setAdding(true)}><FontAwesomeIcon icon={faPlus} /> 작품 추가</ActionButton>
                    {!!selectedList.items.length && <ActionButton onClick={() => { manageMutation.reset(); setManaging(true); }}><FontAwesomeIcon icon={faListCheck} /> 관리</ActionButton>}
                  </div>
                </div>
                {selectedList.items.length > 0 ? (
                  <div className="posterGrid" role="list">
                    {selectedList.items.map((item) => (
                      <article className="posterCardSlot" key={item.media_id} role="listitem">
                        <PosterButton
                          onOpen={() => item.entry_id ? onOpenDetail(item.entry_id) : onOpenCatalog(item)}
                          placeholder={getMediaTypeLabel(item.library_category || item.media_type)}
                          posterUrl={item.poster_url}
                          title={item.title}
                        />
                        <div className="posterMetaRow"><OverflowText className="posterSummary posterSummaryText" tooltip={[getMediaTypeLabel(item.library_category || item.media_type), item.year].filter(Boolean).join(" · ")}>{[getMediaTypeLabel(item.library_category || item.media_type), item.year].filter(Boolean).join(" · ")}</OverflowText></div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <Notice>
                    아직 추가한 작품이 없습니다.
                  </Notice>
                )}
              </>
            )}
          </section>
        </>
      ) : (
        <>
          <PageHeading
            actions={<ActionButton variant="primary" onClick={() => { createMutation.reset(); setEditorTarget("new"); }}><FontAwesomeIcon icon={faPlus} /> 새 리스트</ActionButton>}
            title="리스트"
          />
          {listsQuery.error && <Notice state="error">{listsQuery.error.message}</Notice>}
          {!listsQuery.isPending && !listsQuery.error && lists.length === 0 && (
            <Notice>
              만든 리스트가 없습니다. 새 리스트를 만들어 주세요.
            </Notice>
          )}
          {lists.length > 0 && (
            <div className="listCoverGrid">
              {lists.map((item) => (
                <button className={`listCoverCard${item.cover_url ? " hasCover" : ""}`} key={item.id} onClick={() => onNavigate(item.id)} type="button">
                  {item.cover_url && <img alt="" loading="lazy" src={item.cover_url} style={{ objectPosition: `${item.cover_focus_x * 100}% ${item.cover_focus_y * 100}%` }} />}
                  <span className="listCoverCopy">
                    <OverflowText as="strong" focusParent lines={2} tooltip={item.title}>{item.title}</OverflowText>
                    {item.description && <OverflowText lines={2} tooltip={item.description}>{item.description}</OverflowText>}
                  </span>
                  <span className="listCoverCount">{item.item_count}개 항목</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {editorTarget && (
        <ListMetadataDialog
          dismiss={editorTarget === "new" ? createMutation.isSuccess : updateMutation.isSuccess}
          initial={editorTarget === "new" ? undefined : editorTarget}
          error={editorTarget === "new" ? createMutation.error?.message : (
            updateMutation.error instanceof PartialSaveError && updateMutation.error.completedSteps.length
              ? `리스트 정보는 저장했습니다. 표지 변경만 다시 저장해 주세요. (${updateMutation.error.message})`
              : updateMutation.error?.message
          )}
          pending={createMutation.isPending || updateMutation.isPending}
          onClose={closeEditor}
          onSave={(payload, cover) => editorTarget === "new"
            ? createMutation.mutate(payload)
            : updateMutation.mutate({ cover, id: editorTarget.id, payload })}
        />
      )}

      {selectedList && adding && (
        <AddListItemsDialog
          current={selectedList.items}
          library={library}
          loadingLibrary={loadingLibrary}
          preferences={preferences}
          pendingKey={addLibraryMutation.isPending
            ? `media:${addLibraryMutation.variables?.mediaId}`
            : addCatalogMutation.isPending && addCatalogMutation.variables
              ? `catalog:${addCatalogMutation.variables.result.provider_key}:${addCatalogMutation.variables.result.media_type}:${addCatalogMutation.variables.result.provider_id}`
              : ""}
          error={addLibraryMutation.error?.message || addCatalogMutation.error?.message}
          onAddCatalog={(result) => addCatalogMutation.mutateAsync({ targetListId: selectedList.id, result }).then(() => undefined)}
          onAddLibrary={(mediaId) => addLibraryMutation.mutateAsync({ targetListId: selectedList.id, mediaId }).then(() => undefined)}
          onClose={() => { setAdding(false); addLibraryMutation.reset(); addCatalogMutation.reset(); }}
        />
      )}

      {selectedList && sharing && <ListShareDialog list={selectedList} onUpdated={(updated) => applyUpdated(updated, false)} onClose={() => setSharing(false)} />}

      {deleteTarget && (
        <DialogFrame dismiss={deleteMutation.isSuccess} className="destructiveActionDialog" closeDisabled={deleteMutation.isPending} onClose={closeDelete} title="리스트 삭제">
          <DestructiveActionConfirm
            confirmLabel="삭제"
            description="리스트만 삭제되며 라이브러리의 작품과 기록은 그대로 남습니다."
            error={deleteMutation.error?.message}
            loading={deleteMutation.isPending}
            onConfirm={() => deleteMutation.mutate(deleteTarget.id)}
            subject={deleteTarget.title}
          />
        </DialogFrame>
      )}
    </section>
  );
}


function ListMetadataDialog({
  dismiss,
  error,
  initial,
  onClose,
  onSave,
  pending
}: {
  dismiss: boolean;
  error?: string;
  initial?: MediaList;
  onClose: () => void;
  onSave: (payload: MediaListWrite, cover: ListCoverUpdate) => void;
  pending: boolean;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [focusTarget, setFocusTarget] = useState<ListCoverFocusTarget>();
  const [coverUpdate, setCoverUpdate] = useState<ListCoverUpdate>({ kind: "keep" });
  const [replacementPreviewUrl, setReplacementPreviewUrl] = useState("");
  const [selectionError, setSelectionError] = useState("");
  const busy = pending;
  useEffect(() => {
    if (coverUpdate.kind !== "replace") {
      setReplacementPreviewUrl("");
      return;
    }
    const nextUrl = URL.createObjectURL(coverUpdate.file);
    setReplacementPreviewUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [coverUpdate]);
  const selectCover = (file?: File) => {
    if (!file) return;
    const validationError = artworkSelectionError(file);
    setSelectionError(validationError);
    if (!validationError) setFocusTarget({ file, initialFocus: defaultArtworkFocus });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    onSave({ title, description }, coverUpdate);
  };
  const previewUrl = coverUpdate.kind === "replace"
    ? replacementPreviewUrl
    : coverUpdate.kind === "remove" ? "" : initial?.cover_url ?? "";
  const customCover = coverUpdate.kind === "replace"
    || coverUpdate.kind === "focus"
    || coverUpdate.kind === "keep" && Boolean(initial?.has_custom_cover);
  const coverFocus = coverUpdate.kind === "replace" || coverUpdate.kind === "focus"
    ? coverUpdate.focus
    : coverUpdate.kind === "remove" ? defaultArtworkFocus : {
        x: artworkFocusCoordinate(initial?.cover_focus_x),
        y: artworkFocusCoordinate(initial?.cover_focus_y)
      };
  const adjustCover = () => {
    if (busy || !previewUrl || !customCover) return;
    setSelectionError("");
    if (coverUpdate.kind === "replace") {
      setFocusTarget({ file: coverUpdate.file, initialFocus: coverFocus });
      return;
    }
    setFocusTarget({ imageUrl: previewUrl, initialFocus: coverFocus });
  };
  const applyCoverFocus = async (focus: ArtworkFocus) => {
    if (!focusTarget) return;
    setCoverUpdate(focusTarget.file
      ? { kind: "replace", file: focusTarget.file, focus }
      : { kind: "focus", focus });
    setFocusTarget(undefined);
  };
  const changed = !initial
    || title !== initial.title
    || description !== initial.description
    || coverUpdate.kind !== "keep";
  return (
    <DialogFrame dismiss={dismiss} className={initial ? "mediaArtworkDialog listMetadataDialog" : "trackingDialog"} closeDisabled={busy} onBack={focusTarget ? () => setFocusTarget(undefined) : undefined} onClose={onClose} title={focusTarget ? "표지 위치 조정" : initial ? "리스트 수정" : "새 리스트"}>
      {focusTarget ? <ArtworkFocusStage
        busy={false}
        file={focusTarget.file}
        imageUrl={focusTarget.imageUrl}
        initialFocus={focusTarget.initialFocus}
        onCancel={() => setFocusTarget(undefined)}
        onSave={applyCoverFocus}
        previewKind="listCover"
        saveLabel="변경 적용"
      /> : <form className="trackingForm listMetadataForm" onSubmit={submit}>
        {initial && <div className="listMetadataArtwork">
          <ArtworkOption
            statusLabel={customCover ? "사용자 이미지" : "기본 표지"}
            kind="listCover" label="표지" resetLabel="기본 표지"
            actionsDescription="1600 × 800px (2:1) 권장 · JPG/PNG/WebP · 최대 15MB"
            focus={coverFocus} onAdjustFocus={adjustCover}
            custom={customCover} disabled={busy} imageUrl={previewUrl}
            preview={<div className="listCoverCard listCoverPreview">{previewUrl && <img alt="표지 미리보기" src={previewUrl} style={{ objectPosition: `${coverFocus.x * 100}% ${coverFocus.y * 100}%` }} />}</div>}
            resetting={false} onReset={() => setCoverUpdate({ kind: "remove" })} onSelect={selectCover}
          />
          {selectionError && <Notice state="error">{selectionError}</Notice>}
        </div>}
        <FormField className="notesField" label="제목">
          {(controlId) => <input autoFocus className="formControl" id={controlId} maxLength={160} required value={title} onChange={(event) => setTitle(event.target.value)} />}
        </FormField>
        <FormField className="notesField" label="설명">
          {(controlId) => <textarea className="formControl" id={controlId} maxLength={10000} placeholder="선택 사항" value={description} onChange={(event) => setDescription(event.target.value)} />}
        </FormField>
        {error && <Notice state="error">{error}</Notice>}
        <div className="trackingActions">
          <ActionButton data-dialog-close disabled={busy}>취소</ActionButton>
          <ActionButton className="saveButton" disabled={!title.trim() || busy || !changed} loading={pending} loadingLabel="저장 중" type="submit" variant="primary">변경 저장</ActionButton>
        </div>
      </form>}
    </DialogFrame>
  );
}


function AddListItemsDialog({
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
  library: LibrarySummary[];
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
  const currentMediaIds = useMemo(() => new Set(current.map((item) => item.media_id)), [current]);
  const currentProviderKeys = useMemo(() => new Set(current.map((item) => (
    `${item.provider_key}:${item.media_type}:${item.provider_id}`
  ))), [current]);
  const normalizedLibraryQuery = libraryQuery.trim().toLocaleLowerCase();
  const filteredLibrary = library.filter((item) => (
    !normalizedLibraryQuery || `${item.title} ${item.release_year ?? ""}`.toLocaleLowerCase().includes(normalizedLibraryQuery)
  ));
  const catalogQuery = useQuery({
    queryKey: queryKeys.lists.pickerSearch(searchTerm, mediaType, preferences.search_sources),
    queryFn: ({ signal }): Promise<SearchResponse> => searchMedia(searchTerm, mediaType, signal),
    enabled: source === "search" && !!searchTerm,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });
  const seen = new Set<string>();
  const results = (catalogQuery.data?.results ?? []).filter((result) => {
    const key = `${result.provider_key}:${result.media_type}:${result.provider_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return (
    <DialogFrame className="listItemsDialog" closeDisabled={!!pendingKey} onClose={onClose} title="작품 추가">
      <SegmentedControl
        ariaLabel="작품을 찾을 곳"
        options={[{ label: "라이브러리", value: "library" }, { label: "전체 검색", value: "search" }]}
        value={source}
        onChange={setSource}
      />
      {source === "library" ? (
        <div className="listPickerBody">
          <input aria-label="라이브러리 작품 검색" autoFocus className="formControl" placeholder="제목 검색" value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} />
          {loadingLibrary ? (
            <div className="listPickerScroll listPickerLoading"><LoadingSpinner label="라이브러리를 불러오는 중입니다" /></div>
          ) : (
            <>
              {!filteredLibrary.length && <Notice>{library.length ? "검색 결과가 없습니다" : "라이브러리에 작품이 없습니다. 전체 검색에서 작품을 찾아 추가할 수 있습니다."}</Notice>}
              <div className="posterGrid listPickerScroll">
                {filteredLibrary.map((item) => (
                  <MediaPickerItem
                    added={currentMediaIds.has(item.media_id)}
                    key={item.media_id}
                    meta={[item.release_year, getMediaTypeLabel(item.library_category || item.media_type)].filter(Boolean).join(" · ")}
                    pending={pendingKey === `media:${item.media_id}`}
                    disabled={!!pendingKey}
                    posterUrl={item.poster_url}
                    title={item.title}
                    onAdd={() => onAddLibrary(item.media_id)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="listPickerBody">
          <TopSearchBar inline activeMediaType={mediaType} initialQuery={searchTerm}
            onSearch={(query, type) => { setSearchTerm(query); setMediaType(type); }} />
          {catalogQuery.error && <Notice state="error">{catalogQuery.error.message}</Notice>}
          {!searchTerm && <Notice>라이브러리에 없는 작품도 제목으로 검색해 추가할 수 있습니다.</Notice>}
          {!catalogQuery.isFetching && searchTerm && !catalogQuery.error && !results.length && <Notice>검색 결과가 없습니다</Notice>}
          {!!catalogQuery.data?.problems.length && <Notice state="warning">{catalogQuery.data.problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>}
          {catalogQuery.isFetching ? (
            <div className="listPickerScroll"><PosterShelfSkeleton count={6} layout="grid" showAction /></div>
          ) : (
            <div className="posterGrid listPickerScroll">
              {results.map((result) => {
                const key = `${result.provider_key}:${result.media_type}:${result.provider_id}`;
                return (
                  <MediaPickerItem
                    added={currentProviderKeys.has(key)}
                    key={key}
                    meta={[getMediaTypeLabel(result.library_category || result.media_type), result.year, result.provider_name].filter(Boolean).join(" · ")}
                    pending={pendingKey === `catalog:${key}`}
                    disabled={!!pendingKey}
                    posterUrl={result.poster_url}
                    title={result.title}
                    onAdd={() => onAddCatalog(result)}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
      {error && <Notice state="error">{error}</Notice>}
      <div className="dialogActions"><ActionButton data-dialog-close disabled={!!pendingKey}>닫기</ActionButton></div>
    </DialogFrame>
  );
}


function MediaPickerItem({
  added,
  disabled,
  meta,
  onAdd,
  pending,
  posterUrl,
  title
}: {
  added: boolean;
  disabled: boolean;
  meta: string;
  onAdd: () => Promise<void>;
  pending: boolean;
  posterUrl: string;
  title: string;
}) {
  return (
    <article className="posterCardSlot">
      <PosterButton disabled={added || disabled} title={title} label={added ? `${title}: 이미 담긴 작품` : `${title} 리스트에 추가`} posterUrl={posterUrl} placeholder="작품" onOpen={() => { if (!added && !disabled) void onAdd().catch(() => undefined); }} />
      <div className="posterMetaRow"><OverflowText className="posterSummary posterSummaryText" tooltip={meta}>{meta}</OverflowText></div>
      <ActionButton className="searchAction" disabled={added || disabled} loading={pending} loadingLabel="추가 중" onClick={() => void onAdd().catch(() => undefined)} size="compact" variant={added ? "secondary" : "primary"}>
        <FontAwesomeIcon icon={added ? faCheck : faPlus} /> {added ? "담김" : "추가"}
      </ActionButton>
    </article>
  );
}


function SortablePosterItem({ item, pending, onRemove }: {
  item: MediaListItem;
  pending: boolean;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.media_id, disabled: pending });
  return (
    <article ref={setNodeRef} className={`posterCardSlot listManagePosterSlot${isDragging ? " dragging" : ""}`} style={{ transform: DndCss.Transform.toString(transform), transition }}>
      <PosterButton disabled onOpen={() => undefined} placeholder={getMediaTypeLabel(item.library_category || item.media_type)} posterUrl={item.poster_url} title={item.title} />
      <div className="posterMetaRow"><OverflowText className="posterSummary posterSummaryText" tooltip={[getMediaTypeLabel(item.library_category || item.media_type), item.year].filter(Boolean).join(" · ")}>{[getMediaTypeLabel(item.library_category || item.media_type), item.year].filter(Boolean).join(" · ")}</OverflowText></div>
      <button {...attributes} {...listeners} aria-label={`${item.title} 순서 이동`} className="listManagePosterDrag" disabled={pending} title="드래그하여 순서 변경" type="button" />
      <IconButton className="listManageRemove" disabled={pending} label={`${item.title} 빼기`} onClick={onRemove}><FontAwesomeIcon icon={faXmark} /></IconButton>
    </article>
  );
}

function ManageListItemsEditor({
  error,
  initial,
  onCancel,
  onSave,
  pending
}: {
  error?: string;
  initial: MediaListItem[];
  onCancel: () => void;
  onSave: (mediaIds: number[]) => void;
  pending: boolean;
}) {
  const [items, setItems] = useState(initial);
  const changed = items.length !== initial.length || items.some((item, index) => item.media_id !== initial[index]?.media_id);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (pending || !over || active.id === over.id) return;
    setItems((current) => {
      const source = current.findIndex((item) => item.media_id === active.id);
      const target = current.findIndex((item) => item.media_id === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };
  return (
    <div className="listManageInline">
      <div className="settingsSectionHeading">
        <h2>작품 관리</h2>
        <div className="artworkEditorActions">
          <ActionButton disabled={pending} onClick={onCancel}>취소</ActionButton>
          <ActionButton disabled={!changed} loading={pending} loadingLabel="저장 중" onClick={() => onSave(items.map((item) => item.media_id))} variant="primary">저장</ActionButton>
        </div>
      </div>
      {!items.length && <Notice>리스트에 담긴 작품이 없습니다.</Notice>}
      <DndContext collisionDetection={closestCenter} sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={items.map((item) => item.media_id)} strategy={rectSortingStrategy}>
          <div className="posterGrid" role="list">
            {items.map((item) => <SortablePosterItem key={item.media_id} item={item} pending={pending} onRemove={() => setItems((current) => current.filter((currentItem) => currentItem.media_id !== item.media_id))} />)}
          </div>
        </SortableContext>
      </DndContext>
      {error && <Notice state="error">{error}</Notice>}
    </div>
  );
}
