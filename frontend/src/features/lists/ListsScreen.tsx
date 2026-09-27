import { faArrowLeft } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactElement, type ReactNode, useState } from "react";

import {
  addCatalogMediaToList, addLibraryMediaToList, convertMediaList, createMediaList, deleteMediaList,
  deleteMediaListCover, getMediaList, listMediaLists, saveMediaListItems,
  updateMediaList, updateMediaListCoverFocus, updateSmartListRules, uploadMediaListCover
} from "../../api/lists";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, LoadingSpinner, Notice, PageHeading } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cacheMediaList, invalidateListMemberships, removeMediaList } from "../../lib/listCache";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import { queryKeys } from "../../lib/queryKeys";
import type { LibrarySummary } from "../../types/library";
import type { MediaList, MediaListKind, MediaListWrite, SmartListRules, SmartListSort } from "../../types/lists";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { AddListItemsDialog } from "./ListItemsEditors";
import { type ListCoverUpdate } from "./listMetadataChanges";
import { ListMetadataDialog } from "./ListMetadataDialog";
import { ListDetailView, ListIndexView } from "./ListViews";
import { ListShareDialog } from "./ListShareDialog";
import { SmartListRulesDialog } from "./SmartListRulesDialog";

type ListSaveStep = "details" | "cover";
// Rule and sort saves each send the whole rules, so they run one at a time in the order made.
const rulesMutationScope = { id: "smart-list-rules" };
// The dialog edits the conditions and the limit, and leaves no limit as a missing key.
type SmartListRulesChange = Pick<SmartListRules, "conditions" | "limit"> | { sort: SmartListSort };
type ListDialog =
  | { kind: "create" }
  | { kind: "edit"; list: MediaList }
  | { kind: "delete"; list: MediaList }
  | { kind: "add" }
  | { kind: "share" }
  | { kind: "rules" };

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
  const [dialog, setDialog] = useState<ListDialog | null>(startEditingRules && listId !== undefined ? { kind: "rules" } : null);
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
  // Each save changes only its own part and merges it into the rules as saved when it runs, so a
  // queued save builds on the one before it, whether that one succeeded or failed.
  const saveRules = async ({ change, listId }: { change: SmartListRulesChange; listId: number }) => {
    const saved = queryClient.getQueryData<MediaList>(queryKeys.lists.detail(listId))?.rules;
    if (!saved) throw new Error("리스트를 다시 불러온 뒤 저장해 주세요");
    return updateSmartListRules(listId, { ...saved, ...change });
  };
  const rulesMutation = useMutation({
    mutationFn: saveRules,
    scope: rulesMutationScope,
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated, false);
      showToast("조건을 저장했습니다");
    }
  });
  const sortMutation = useMutation({
    mutationFn: ({ listId, sort }: { listId: number; sort: SmartListSort }) => saveRules({ change: { sort }, listId }),
    scope: rulesMutationScope,
    onSuccess: (updated) => cacheMediaList(queryClient, updated, false),
    onError: (error) => showToast(error.message || "정렬을 저장하지 못했습니다", "error")
  });
  // The picked order shows until its save lands; a failed save falls back to the saved one.
  const shownSort: SmartListSort | undefined = sortMutation.isPending && sortMutation.variables.listId === selectedList?.id
    ? sortMutation.variables.sort
    : selectedList?.rules?.sort;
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

  const closeDialog = () => setDialog(null);

  // Creating and editing share a component, so the kind tells them apart.
  const dialogKey = dialog?.kind;
  let dialogElement: ReactElement | null = null;
  if (dialog?.kind === "create" || dialog?.kind === "edit") {
    dialogElement = <ListMetadataDialog
      key={dialogKey}
      baseline={dialog.kind === "edit" && partialListSave?.id === dialog.list.id ? partialListSave.value : undefined}
      convertError={convertMutation.error?.message}
      convertPending={convertMutation.isPending}
      initial={dialog.kind === "edit" ? dialog.list : undefined}
      error={dialog.kind === "create" ? createMutation.error?.message : (
        updateMutation.error instanceof PartialSaveError && updateMutation.error.completedSteps.length
          ? `리스트 정보는 저장했습니다. 표지 변경만 다시 저장해 주세요. (${updateMutation.error.message})`
          : updateMutation.error?.message
      )}
      pending={createMutation.isPending || updateMutation.isPending}
      onClose={closeDialog}
      onConvertDismiss={() => convertMutation.reset()}
      onConvert={dialog.kind === "edit" ? (kind) => convertMutation.mutate({ id: dialog.list.id, kind }, {
        onSuccess: (updated) => {
          if (updated.kind !== "smart") {
            closeDialog();
            return;
          }
          rulesMutation.reset();
          setDialog({ kind: "rules" });
        }
      }) : undefined}
      onSave={(payload, cover) => dialog.kind === "create"
        ? createMutation.mutate(payload, {
          onSuccess: (created) => {
            closeDialog();
            onNavigate(created.id, { editRules: created.kind === "smart" });
          }
        })
        : updateMutation.mutate({ cover, id: dialog.list.id, payload }, { onSuccess: closeDialog })}
    />;
  } else if (selectedList && dialog?.kind === "add") {
    dialogElement = <AddListItemsDialog
      key={dialogKey}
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
    />;
  } else if (selectedList?.kind === "smart" && selectedList.rules && dialog?.kind === "rules") {
    dialogElement = <SmartListRulesDialog
      key={dialogKey}
      error={rulesMutation.error?.message}
      initialCount={selectedList.item_count}
      initialRules={selectedList.rules}
      pending={rulesMutation.isPending}
      onClose={closeDialog}
      onSave={(rules) => rulesMutation.mutate({ change: { conditions: rules.conditions, limit: rules.limit }, listId: selectedList.id }, { onSuccess: closeDialog })}
    />;
  } else if (selectedList && dialog?.kind === "share") {
    dialogElement = <ListShareDialog key={dialogKey} list={selectedList} onUpdated={(updated) => cacheMediaList(queryClient, updated, false)} onClose={closeDialog} />;
  } else if (dialog?.kind === "delete") {
    dialogElement = <DialogFrame key={dialogKey} size="compact" closeDisabled={deleteMutation.isPending} onClose={closeDialog} title="리스트 삭제">
      <DestructiveActionConfirm
        confirmLabel="삭제"
        description="리스트만 삭제되며 라이브러리의 작품과 기록은 그대로 남습니다."
        error={deleteMutation.error?.message}
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(dialog.list.id, {
          onSuccess: () => {
            closeDialog();
            onNavigate();
          }
        })}
        subject={dialog.list.title}
      />
    </DialogFrame>;
  }

  let content: ReactNode;
  if (listId !== undefined ? detailQuery.isPending && dialog?.kind !== "delete" : listsQuery.isPending) {
    content = <div className="screenCodeLoading"><LoadingSpinner label="리스트를 불러오는 중입니다" /></div>;
  } else if (listId !== undefined && !selectedList) {
    content = <section className="pageScreen">
      <PageHeading title={detailQuery.error ? "리스트를 불러오지 못했습니다" : "리스트를 찾지 못했습니다"} />
      {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
      {detailQuery.error && <ActionButton onClick={() => void detailQuery.refetch()}>다시 시도</ActionButton>}
      <ActionButton onClick={() => onNavigate()}><FontAwesomeIcon icon={faArrowLeft} /> 리스트로 돌아가기</ActionButton>
    </section>;
  } else {
    content = <section className="pageScreen">
      {selectedList ? <ListDetailView
        list={selectedList}
        manageError={manageMutation.error?.message}
        managePending={manageMutation.isPending}
        managing={managing}
        onAdd={() => { addLibraryMutation.reset(); addCatalogMutation.reset(); setDialog({ kind: "add" }); }}
        onCancelManage={() => { setManaging(false); manageMutation.reset(); }}
        onDelete={() => { deleteMutation.reset(); setDialog({ kind: "delete", list: selectedList }); }}
        onEdit={() => { updateMutation.reset(); convertMutation.reset(); setPartialListSave(undefined); setDialog({ kind: "edit", list: selectedList }); }}
        onEditRules={() => { rulesMutation.reset(); setDialog({ kind: "rules" }); }}
        onManage={() => { manageMutation.reset(); setManaging(true); }}
        onNavigateBack={() => onNavigate()}
        onOpenCatalog={({ metadata, raw, ...item }) => metadata && raw && onOpenCatalog({ ...item, metadata, raw })}
        onOpenDetail={onOpenDetail}
        onSaveItems={(mediaIds) => manageMutation.mutate({ targetListId: selectedList.id, mediaIds })}
        onShare={() => setDialog({ kind: "share" })}
        onSortChange={(sort) => sortMutation.mutate({ listId: selectedList.id, sort })}
        sort={shownSort}
      /> : <ListIndexView error={listsQuery.error} lists={lists} onCreate={() => { createMutation.reset(); setDialog({ kind: "create" }); }} onNavigate={onNavigate} />}
    </section>;
  }

  // The presence sits outside the loading and not-found branches so an open dialog survives them.
  return <>
    {content}
    <DialogPresence>{dialogElement}</DialogPresence>
  </>;
}
