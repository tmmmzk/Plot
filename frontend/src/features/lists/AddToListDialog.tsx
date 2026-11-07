import { useT } from "../../i18n";
import { faCheck, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { addCatalogMediaToList, addLibraryMediaToList, listMediaListMemberships, listMediaLists } from "../../api/lists";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, LoadingSpinner, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cacheMediaList } from "../../lib/listCache";
import { queryKeys } from "../../lib/queryKeys";
import type { SearchResult } from "../../types/media";
import styles from "./lists.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";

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
  const membershipQuery = useQuery({
    queryKey: membershipQueryKey,
    queryFn: ({ signal }) => target.kind === "library"
      ? listMediaListMemberships({ mediaId: target.mediaId }, signal)
      : listMediaListMemberships({ mediaType: target.result.media_type, source: target.result.source }, signal)
  });
  const addMutation = useMutation({
    mutationFn: (listId: number) => target.kind === "library"
      ? addLibraryMediaToList(listId, target.mediaId)
      : addCatalogMediaToList(listId, target.result),
    onSuccess: (updated) => {
      cacheMediaList(queryClient, updated, false);
      queryClient.setQueryData<number[]>(membershipQueryKey, (current) => (
        current?.includes(updated.id) ? current : [...(current ?? []), updated.id]
      ));
      void queryClient.invalidateQueries({ queryKey: queryKeys.lists.all, refetchType: "none" });
      showToast(t("lists.add.addedTo", { title: updated.title }));
    }
  });
  const allLists = listsQuery.data ?? [];
  const lists = allLists.filter((list) => list.kind !== "smart");
  const addedListIds = new Set(membershipQuery.data ?? []);
  const loading = listsQuery.isPending || membershipQuery.isPending;
  const loadError = listsQuery.error || membershipQuery.error;

  return (
    <DialogFrame className={styles.addDialog} closeDisabled={addMutation.isPending} onClose={onClose} title={t("detail.catalog.addToList")}>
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
            const pending = addMutation.isPending && addMutation.variables === list.id;
            return (
              <article className={styles.addOption} key={list.id} role="listitem">
                <div className={styles.addCover}>
                  {list.cover_url ? <img alt="" src={list.cover_url} style={{ objectPosition: `${list.cover_focus_x * 100}% ${list.cover_focus_y * 100}%` }} /> : <span aria-hidden="true" />}
                </div>
                <div className={styles.addCopy}>
                  <OverflowText as="strong" tooltip={list.title}>{list.title}</OverflowText>
                  <span>{t("lists.add.itemCount", { count: list.item_count })}</span>
                </div>
                <ActionButton
                  disabled={added || addMutation.isPending}
                  loading={pending}
                  loadingLabel={t("lists.add.adding")}
                  size="compact"
                  variant={added ? "secondary" : "primary"}
                  onClick={() => addMutation.mutate(list.id)}
                >
                  <FontAwesomeIcon icon={added ? faCheck : faPlus} />
                  {added ? t("lists.add.added") : t("detail.catalog.add")}
                </ActionButton>
              </article>
            );
          })}
        </div>
      )}
      {addMutation.error && <Notice className={styles.dialogNotice} state="error">{addMutation.error.message}</Notice>}
      <DialogActions>
        <ActionButton data-dialog-close disabled={addMutation.isPending}>{t("common.dialogFrame.close")}</ActionButton>
      </DialogActions>
    </DialogFrame>
  );
}
