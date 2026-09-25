import { faArrowLeft } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  addCatalogMediaToList, addLibraryMediaToList, convertMediaList, createMediaList, deleteMediaList,
  deleteMediaListCover, getMediaList, listMediaLists, saveMediaListItems,
  updateMediaList, updateMediaListCoverFocus, updateSmartListRules, uploadMediaListCover
} from "../../api/lists";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, LoadingSpinner, Notice, PageHeading } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cacheMediaList, invalidateListMemberships, removeMediaList } from "../../lib/listCache";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import { queryKeys } from "../../lib/queryKeys";
import type { LibrarySummary } from "../../types/library";
import type { MediaList, MediaListKind, MediaListWrite, SmartListRules } from "../../types/lists";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { AddListItemsDialog } from "./ListItemsEditors";
import { ListMetadataDialog, type ListCoverUpdate } from "./ListMetadataDialog";
import { ListDetailView, ListIndexView } from "./ListViews";
import { ListShareDialog } from "./ListShareDialog";
import { SmartListRulesDialog } from "./SmartListRulesDialog";

type ListSaveStep = "details" | "cover";
type ListDialog =
  | { kind: "create" }
  | { kind: "edit"; list: MediaList }
  | { kind: "delete"; list: MediaList }
  | { kind: "add" }
  | { kind: "share" }
  | { kind: "rules" }
  | null;

export function ListsScreen({ library, listId, loadingLibrary, onNavigate, onOpenCatalog, onOpenDetail, preferences, startEditingRules = false }: {
  library: LibrarySummary[];
  listId?: number;
  loadingLibrary: boolean;
  onNavigate: (listId?: number, options?: { editRules?: boolean }) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  startEditingRules?: boolean;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // A new or just-converted smart list has no conditions yet, so its editor opens first.
  const [dialog, setDialog] = useState<ListDialog>(startEditingRules && listId !== undefined ? { kind: "rules" } : null);
  const [managing, setManaging] = useState(false);
  const [partialListSave, setPartialListSave] = useState<{ id: number; value: MediaList; payload: MediaListWrite }>();
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const detailQuery = useQuery({
    queryKey: queryKeys.lists.detail(listId),
    queryFn: ({ signal }) => getMediaList(listId!, signal),
    enabled: listId !== undefined
  });
  const lists = listsQuery.data ?? [];
  const selectedList = detailQuery.data ?? (dialog?.kind === "delete" ? dialog.list : undefined);
  const editorTarget = dialog?.kind === "edit" ? dialog.list : undefined;

  const createMutation = useMutation({
    mutationFn: createMediaList,
    onSuccess: (created) => {
      cacheMediaList(queryClient, created);
      showToast("리스트를 만들었습니다");
    }
  });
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
    onSuccess: ({ value }) => {
      setPartialListSave(undefined);
      cacheMediaList(queryClient, value, false);
      showToast("리스트를 수정했습니다");
    },
    onError: (error, variables) => {
      if (error instanceof PartialSaveError && error.completedSteps.includes("details")) {
        cacheMediaList(queryClient, error.savedValue, false);
        setPartialListSave({ id: variables.id, value: error.savedValue, payload: variables.payload });
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.lists.detail(variables.id) });
    }
  });
  const rulesMutation = useMutation({
    mutationFn: ({ listId, rules }: { listId: number; rules: SmartListRules }) => updateSmartListRules(listId, rules),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated, false);
      showToast("조건을 저장했습니다");
    }
  });
  const convertMutation = useMutation({
    mutationFn: ({ id, kind }: { id: number; kind: MediaListKind }) => convertMediaList(id, kind),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated, false);
      void invalidateListMemberships(queryClient);
      setManaging(false);
      showToast(updated.kind === "smart" ? "스마트 리스트로 전환했습니다" : "일반 리스트로 전환했습니다");
    }
  });
  const deleteMutation = useMutation({
    mutationFn: deleteMediaList,
    onSuccess: (_result, deletedId) => {
      void removeMediaList(queryClient, deletedId);
      showToast("리스트를 삭제했습니다");
    }
  });
  const addLibraryMutation = useMutation({
    mutationFn: ({ targetListId, mediaId }: { targetListId: number; mediaId: number }) => addLibraryMediaToList(targetListId, mediaId),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated);
      void invalidateListMemberships(queryClient);
      showToast("리스트에 추가했습니다");
    }
  });
  const addCatalogMutation = useMutation({
    mutationFn: ({ targetListId, result }: { targetListId: number; result: SearchResult }) => addCatalogMediaToList(targetListId, result),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated);
      void invalidateListMemberships(queryClient);
      showToast("리스트에 추가했습니다");
    }
  });
  const manageMutation = useMutation({
    mutationFn: ({ targetListId, mediaIds }: { targetListId: number; mediaIds: number[] }) => saveMediaListItems(targetListId, mediaIds),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated);
      void invalidateListMemberships(queryClient);
      setManaging(false);
      showToast("작품 목록을 저장했습니다");
    }
  });

  const closeDialog = () => {
    const closing = dialog?.kind;
    const createdListId = closing === "create" && createMutation.isSuccess ? createMutation.data.id : undefined;
    const createdSmart = closing === "create" && createMutation.data?.kind === "smart";
    const convertedToSmart = closing === "edit" && convertMutation.data?.kind === "smart";
    const deletedList = closing === "delete" && deleteMutation.isSuccess;
    setDialog(null);
    if (closing === "create") createMutation.reset();
    if (closing === "edit") {
      setPartialListSave(undefined);
      updateMutation.reset();
      convertMutation.reset();
    }
    if (closing === "delete") deleteMutation.reset();
    if (closing === "rules") rulesMutation.reset();
    if (closing === "add") {
      addLibraryMutation.reset();
      addCatalogMutation.reset();
    }
    if (createdListId !== undefined) onNavigate(createdListId, { editRules: createdSmart });
    if (convertedToSmart) setDialog({ kind: "rules" });
    if (deletedList) onNavigate();
  };

  if (listId !== undefined ? detailQuery.isPending && dialog?.kind !== "delete" : listsQuery.isPending) {
    return <div className="screenCodeLoading"><LoadingSpinner label="리스트를 불러오는 중입니다" /></div>;
  }
  if (listId !== undefined && !selectedList) {
    return <section className="pageScreen">
      <PageHeading title={detailQuery.error ? "리스트를 불러오지 못했습니다" : "리스트를 찾지 못했습니다"} />
      {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
      {detailQuery.error && <ActionButton onClick={() => void detailQuery.refetch()}>다시 시도</ActionButton>}
      <ActionButton onClick={() => onNavigate()}><FontAwesomeIcon icon={faArrowLeft} /> 리스트로 돌아가기</ActionButton>
    </section>;
  }

  return (
    <section className="pageScreen">
      {selectedList ? <ListDetailView
        list={selectedList}
        manageError={manageMutation.error?.message}
        managePending={manageMutation.isPending}
        managing={managing}
        onAdd={() => setDialog({ kind: "add" })}
        onCancelManage={() => { setManaging(false); manageMutation.reset(); }}
        onDelete={() => { deleteMutation.reset(); setDialog({ kind: "delete", list: selectedList }); }}
        onEdit={() => { updateMutation.reset(); setPartialListSave(undefined); setDialog({ kind: "edit", list: selectedList }); }}
        onEditRules={() => { rulesMutation.reset(); setDialog({ kind: "rules" }); }}
        onManage={() => { manageMutation.reset(); setManaging(true); }}
        onNavigateBack={() => onNavigate()}
        onOpenCatalog={({ metadata, raw, ...item }) => metadata && raw && onOpenCatalog({ ...item, metadata, raw })}
        onOpenDetail={onOpenDetail}
        onSaveItems={(mediaIds) => manageMutation.mutate({ targetListId: selectedList.id, mediaIds })}
        onShare={() => setDialog({ kind: "share" })}
      /> : <ListIndexView error={listsQuery.error} lists={lists} onCreate={() => { createMutation.reset(); setDialog({ kind: "create" }); }} onNavigate={onNavigate} />}

      {(dialog?.kind === "create" || dialog?.kind === "edit") && <ListMetadataDialog
        convertError={convertMutation.error?.message}
        convertPending={convertMutation.isPending}
        dismiss={dialog.kind === "create" ? createMutation.isSuccess : updateMutation.isSuccess || convertMutation.isSuccess}
        initial={dialog.kind === "edit" ? dialog.list : undefined}
        error={dialog.kind === "create" ? createMutation.error?.message : (
          updateMutation.error instanceof PartialSaveError && updateMutation.error.completedSteps.length
            ? `리스트 정보는 저장했습니다. 표지 변경만 다시 저장해 주세요. (${updateMutation.error.message})`
            : updateMutation.error?.message
        )}
        pending={createMutation.isPending || updateMutation.isPending}
        onClose={closeDialog}
        onConvert={dialog.kind === "edit" ? (kind) => convertMutation.mutate({ id: dialog.list.id, kind }) : undefined}
        onSave={(payload, cover) => dialog.kind === "create"
          ? createMutation.mutate(payload)
          : updateMutation.mutate({ cover, id: dialog.list.id, payload })}
      />}

      {selectedList && dialog?.kind === "add" && <AddListItemsDialog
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
        onClose={closeDialog}
      />}
      {selectedList?.kind === "smart" && selectedList.rules && dialog?.kind === "rules" && <SmartListRulesDialog
        dismiss={rulesMutation.isSuccess}
        error={rulesMutation.error?.message}
        initialCount={selectedList.item_count}
        initialRules={selectedList.rules}
        pending={rulesMutation.isPending}
        onClose={closeDialog}
        onSave={(rules) => rulesMutation.mutate({ listId: selectedList.id, rules })}
      />}
      {selectedList && dialog?.kind === "share" && <ListShareDialog list={selectedList} onUpdated={(updated) => cacheMediaList(queryClient, updated, false)} onClose={closeDialog} />}
      {dialog?.kind === "delete" && <DialogFrame dismiss={deleteMutation.isSuccess} className="destructiveActionDialog" closeDisabled={deleteMutation.isPending} onClose={closeDialog} title="리스트 삭제">
        <DestructiveActionConfirm
          confirmLabel="삭제"
          description="리스트만 삭제되며 라이브러리의 작품과 기록은 그대로 남습니다."
          error={deleteMutation.error?.message}
          loading={deleteMutation.isPending}
          onConfirm={() => deleteMutation.mutate(dialog.list.id)}
          subject={dialog.list.title}
        />
      </DialogFrame>}
    </section>
  );
}
