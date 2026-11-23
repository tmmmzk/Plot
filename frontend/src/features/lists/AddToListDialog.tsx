import { useT } from "../../i18n";
import { faCheck, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { addCatalogMediaToList, addLibraryMediaToList, listMediaListMemberships, listMediaLists, removeMediaFromList, type ListWork } from "../../api/lists";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, LoadingSpinner, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaListSummary } from "../../types/lists";
import type { SearchResult } from "../../types/media";
import styles from "./lists.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";

// Every change made from this dialog, for any work, so the shared reading waits for all of them.
const LIST_CHANGE_KEY = ["mediaListChange"] as const;

type AddToListTarget =
  | { kind: "library"; mediaId: number }
  | { kind: "catalog"; result: SearchResult };

export function AddToListDialog({ onClose, target }: {
  onClose: () => void;
  target: AddToListTarget;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const membershipQueryKey = target.kind === "library"
    ? queryKeys.lists.libraryMemberships(target.mediaId)
    : queryKeys.lists.catalogMemberships(target.result.source.provider, target.result.media_type, target.result.source.id);
  const listsQuery = useQuery({
    queryKey: queryKeys.lists.all,
    queryFn: ({ signal }) => listMediaLists(signal)
  });
  const work: ListWork = target.kind === "library"
    ? { mediaId: target.mediaId }
    : { mediaType: target.result.media_type, source: target.result.source };
  const membershipQuery = useQuery({
    queryKey: membershipQueryKey,
    queryFn: ({ signal }) => listMediaListMemberships(work, signal)
  });
  // Shows a list as holding the work or not, with its count, before the server answers.
  const showMembership = (listId: number, holds: boolean) => {
    const current = queryClient.getQueryData<number[]>(membershipQueryKey) ?? [];
    if (current.includes(listId) === holds) return;
    queryClient.setQueryData<number[]>(membershipQueryKey, holds ? [...current, listId] : current.filter((id) => id !== listId));
    queryClient.setQueryData<MediaListSummary[]>(queryKeys.lists.all, (lists) => lists?.map((list) => (
      list.id === listId ? { ...list, item_count: Math.max(0, list.item_count + (holds ? 1 : -1)) } : list
    )));
  };
  const changeMutation = useMutation({
    mutationKey: LIST_CHANGE_KEY,
    // Changes for this work run one after another, so a removal pressed while an add is still on its way lands
    // after it. The queue belongs to the query client, so it holds even when the dialog is closed and reopened.
    scope: { id: JSON.stringify(membershipQueryKey) },
    mutationFn: ({ listId, remove }: { listId: number; remove: boolean }) => {
      if (remove) return removeMediaFromList(listId, work);
      return target.kind === "library"
        ? addLibraryMediaToList(listId, target.mediaId)
        : addCatalogMediaToList(listId, target.result);
    },
    // Runs at the press, also for a change waiting its turn.
    onMutate: async ({ listId, remove }) => {
      // A lookup still on its way would land over the change shown here.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: membershipQueryKey }),
        queryClient.cancelQueries({ queryKey: queryKeys.lists.all, exact: true })
      ]);
      showMembership(listId, !remove);
    },
    // The row already shows the change, so a success says nothing more. A refusal is told, and the reading below
    // puts the row back.
    onError: (error) => showToast(error.message, "error"),
    // Once the last list change has landed, for this work or any other, whether each succeeded or not, the lists
    // are read again from the server in place of working out each change. The reading covers every work's lists and
    // their counts, so reading earlier would put back a row, here or in another work's dialog, still waiting its turn.
    onSettled: () => {
      // This change still counts as pending here, so one means nothing else is on its way.
      if (queryClient.isMutating({ mutationKey: LIST_CHANGE_KEY }) > 1) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.lists.memberships });
      void queryClient.invalidateQueries({ queryKey: queryKeys.lists.all, exact: true });
      // Lists shown elsewhere, such as on the home screen.
      void queryClient.invalidateQueries({ queryKey: queryKeys.lists.detailRoot });
    }
  });
  const allLists = listsQuery.data ?? [];
  const lists = allLists.filter((list) => list.kind !== "smart");
  const addedListIds = new Set(membershipQuery.data ?? []);
  const loading = listsQuery.isPending || membershipQuery.isPending;
  const loadError = listsQuery.error || membershipQuery.error;

  return (
    <DialogFrame className={styles.addDialog} onClose={onClose} title={t("detail.catalog.addToList")}>
      {loading && <div className={styles.dialogLoading}><LoadingSpinner label={t("lists.add.loading")} /></div>}
      {loadError && (
        <>
          <Notice className={styles.dialogNotice} state="error">{loadError.message}</Notice>
          <ActionButton onClick={() => {
            void listsQuery.refetch();
            void membershipQuery.refetch();
          }}>{t("detail.retry")}</ActionButton>
        </>
      )}
      {!loading && !loadError && lists.length === 0 && (
        <Notice className={styles.dialogNotice}>{allLists.length
          ? t("lists.add.noManual")
          : t("lists.add.noLists")}</Notice>
      )}
      {!loading && !loadError && lists.length > 0 && (
        <div className={styles.addOptions} role="list">
          {lists.map((list) => {
            const added = addedListIds.has(list.id);
            return (
              <article className={styles.addOption} key={list.id} role="listitem">
                <div className={styles.addCover}>
                  {list.cover_url ? <img alt="" src={list.cover_url} style={{ objectPosition: `${list.cover_focus_x * 100}% ${list.cover_focus_y * 100}%` }} /> : <span aria-hidden="true" />}
                </div>
                <div className={styles.addCopy}>
                  <OverflowText as="strong" tooltip={list.title}>{list.title}</OverflowText>
                  <span className={styles.addMeta}>
                    {t("lists.add.itemCount", { count: list.item_count })}
                    {added && <span className={styles.addedMark}><FontAwesomeIcon icon={faCheck} />{t("lists.add.added")}</span>}
                  </span>
                </div>
                <ActionButton
                  size="compact"
                  variant={added ? "secondary" : "primary"}
                  onClick={() => changeMutation.mutate({ listId: list.id, remove: added })}
                >
                  {!added && <FontAwesomeIcon icon={faPlus} />}
                  {added ? t("lists.add.remove") : t("detail.catalog.add")}
                </ActionButton>
              </article>
            );
          })}
        </div>
      )}
      <DialogActions>
        <ActionButton data-dialog-close>{t("common.dialogFrame.close")}</ActionButton>
      </DialogActions>
    </DialogFrame>
  );
}
