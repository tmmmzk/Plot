import { useT } from "../../i18n";
import { faArrowLeft } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactElement, type ReactNode, useState } from "react";

import {
  addCatalogMediaToList, addLibraryMediaToList, convertMediaList, createMediaList, deleteMediaList,
  deleteMediaListCover, getMediaList, listMediaLists, saveMediaListItems,
  updateMediaList, updateMediaListCoverFocus, updateSmartListRules, uploadMediaListCover
} from "../../api/lists";
import { ApiError } from "../../api/client";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, DocumentTitle, LoadingState, Notice, PageHeading, PageScreen } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cacheMediaList, invalidateListMemberships, removeMediaList } from "../../lib/listCache";
import { workKey } from "../../lib/mediaDefinitions";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaList, MediaListKind, MediaListWrite, SmartListRulesPatch, SmartListSort } from "../../types/lists";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { AddListItemsDialog } from "./ListItemsEditors";
import { type ListCoverUpdate } from "./listMetadataChanges";
import { ListMetadataDialog } from "./ListMetadataDialog";
import { ListDetailView, ListIndexView } from "./ListViews";
import { ListShareDialog } from "./ListShareDialog";
import { type ListItemOpeners, openListItem } from "./openListItem";
import { SmartListRulesDialog } from "./SmartListRulesDialog";

type ListSaveStep = "details" | "cover";
type ListDialog =
  | { kind: "create" }
  | { kind: "edit"; list: MediaList }
  | { kind: "delete"; list: MediaList }
  | { kind: "add" }
  | { kind: "share" }
  | { kind: "rules" };

export function ListsScreen({ listId, onNavigate, onOpenCatalog, onOpenWork, preferences, startEditingRules = false }: ListItemOpeners & {
  listId?: number;
  onNavigate: (listId?: number, options?: { editRules?: boolean }) => void;
  preferences: UserPreferences;
  startEditingRules?: boolean;
}) {
  const t = useT();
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
    },
    onError: (error, variables) => {
      if (error instanceof PartialSaveError && error.completedSteps.includes("details")) {
        cacheMediaList(queryClient, error.savedValue, false);
        setPartialListSave({ id: variables.id, value: error.savedValue, payload: variables.payload });
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.lists.detail(variables.id) });
    }
  });
  // Saves send only what they change and the server merges it. Saves for one list still run in the
  // order made, so quick sort changes land as picked; other lists do not wait on them.
  const rulesScope = { id: `smart-list-rules:${listId}` };
  const rulesMutation = useMutation({
    mutationFn: ({ change, listId }: { change: SmartListRulesPatch; listId: number }) => updateSmartListRules(listId, change),
    scope: rulesScope,
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated, false);
      showToast(t("lists.screen.rulesSaved"));
    }
  });
  const sortMutation = useMutation({
    mutationFn: ({ listId, sort }: { listId: number; sort: SmartListSort }) => updateSmartListRules(listId, { sort }),
    scope: rulesScope,
    onSuccess: (updated) => cacheMediaList(queryClient, updated, false),
    onError: (error) => showToast(error.message || t("lists.screen.sortFailed"), "error")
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
    }
  });
  const deleteMutation = useMutation({
    mutationFn: deleteMediaList,
    onSuccess: (_result, deletedId) => {
      void removeMediaList(queryClient, deletedId);
    }
  });
  const addLibraryMutation = useMutation({
    mutationFn: ({ targetListId, mediaId }: { targetListId: number; mediaId: number }) => addLibraryMediaToList(targetListId, mediaId),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated);
      void invalidateListMemberships(queryClient);
    }
  });
  const addCatalogMutation = useMutation({
    mutationFn: ({ targetListId, result }: { targetListId: number; result: SearchResult }) => addCatalogMediaToList(targetListId, result),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated);
      void invalidateListMemberships(queryClient);
    }
  });
  const manageMutation = useMutation({
    mutationFn: ({ targetListId, mediaIds, baseMediaIds }: { targetListId: number; mediaIds: number[]; baseMediaIds: number[] }) =>
      saveMediaListItems(targetListId, mediaIds, baseMediaIds),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated);
      void invalidateListMemberships(queryClient);
      setManaging(false);
    }
  });

  // A save refused for the list having changed since editing began starts again from the list as it now is.
  const reloadManagedItems = async () => {
    const read = await detailQuery.refetch();
    if (read.status !== "success") throw read.error;
    manageMutation.reset();
    return read.data.items;
  };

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
          ? t("lists.screen.partialSave", { error: updateMutation.error.message })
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
      preferences={preferences}
      pendingKey={addLibraryMutation.isPending
        ? `media:${addLibraryMutation.variables?.mediaId}`
        : addCatalogMutation.isPending && addCatalogMutation.variables
          ? `catalog:${workKey(addCatalogMutation.variables.result)}`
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
      onSave={(rules) => rulesMutation.mutate({ change: { conditions: rules.conditions, limit: rules.limit ?? null }, listId: selectedList.id }, { onSuccess: closeDialog })}
    />;
  } else if (selectedList && dialog?.kind === "share") {
    dialogElement = <ListShareDialog key={dialogKey} list={selectedList} onUpdated={(updated) => cacheMediaList(queryClient, updated, false)} onClose={closeDialog} />;
  } else if (dialog?.kind === "delete") {
    dialogElement = <DialogFrame key={dialogKey} size="compact" closeDisabled={deleteMutation.isPending} onClose={closeDialog} title={t("lists.screen.deleteTitle")}>
      <DestructiveActionConfirm
        confirmLabel={t("lists.view.delete")}
        description={t("lists.screen.deleteDescription")}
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
    content = <LoadingState label={t("lists.add.loading")} screen />;
  } else if (listId !== undefined && !selectedList) {
    content = <PageScreen>
      <PageHeading title={detailQuery.error ? t("lists.screen.loadFailed") : t("lists.screen.notFound")} />
      {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
      {detailQuery.error && <ActionButton onClick={() => void detailQuery.refetch()}>{t("detail.retry")}</ActionButton>}
      <ActionButton onClick={() => onNavigate()}><FontAwesomeIcon icon={faArrowLeft} /> {t("lists.screen.back")}</ActionButton>
    </PageScreen>;
  } else {
    content = <PageScreen>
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
        onOpenItem={(item) => openListItem(item, { onOpenCatalog, onOpenWork })}
        onReloadItems={manageMutation.error instanceof ApiError && manageMutation.error.code === "list_items_changed" ? reloadManagedItems : undefined}
        onSaveItems={(mediaIds, baseMediaIds) => manageMutation.mutate({ targetListId: selectedList.id, mediaIds, baseMediaIds })}
        onShare={() => setDialog({ kind: "share" })}
        onSortChange={(sort) => sortMutation.mutate({ listId: selectedList.id, sort })}
        sort={shownSort}
      /> : <ListIndexView error={listsQuery.error} lists={lists} onCreate={() => { createMutation.reset(); setDialog({ kind: "create" }); }} onNavigate={onNavigate} />}
    </PageScreen>;
  }

  // The presence sits outside the loading and not-found branches so an open dialog survives them.
  return <>
    <DocumentTitle title={selectedList?.title} />
    {content}
    <DialogPresence>{dialogElement}</DialogPresence>
  </>;
}
