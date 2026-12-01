import { useT } from "../../i18n";
import { faCheck, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";

import { listMediaListMemberships, listMediaLists } from "../../api/lists";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, LoadingSpinner, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaListSummary } from "../../types/lists";
import type { SearchResult } from "../../types/media";
import styles from "./lists.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";
import { type ListWorkRef, useListItemChange, useWorkListPicks } from "./listMembership";

type AddToListTarget =
  | { kind: "library"; work: ListWorkRef & { id: number } }
  | { kind: "catalog"; result: SearchResult };

/**
 * The manual lists, each putting the work in or taking it out. A change shows at once and is saved behind it, one
 * after another per list, so the dialog can be closed while they are still on their way.
 */
export function AddToListDialog({ onClose, target }: {
  onClose: () => void;
  target: AddToListTarget;
}) {
  const t = useT();
  const work: ListWorkRef = target.kind === "library" ? target.work : target.result;
  const membershipQueryKey = target.kind === "library"
    ? queryKeys.lists.libraryMemberships(target.work.id)
    : queryKeys.lists.catalogMemberships(target.result.source.provider, target.result.media_type, target.result.source.id);
  const listsQuery = useQuery({
    queryKey: queryKeys.lists.all,
    queryFn: ({ signal }) => listMediaLists(signal)
  });
  // Which lists hold the work is dropped once the dialog closes, so another opening reads it with its loading state
  // rather than showing what a change since, or a reading cut off by closing, left behind.
  const membershipQuery = useQuery({
    queryKey: membershipQueryKey,
    gcTime: 0,
    queryFn: ({ signal }) => listMediaListMemberships(
      target.kind === "library" ? { mediaId: target.work.id } : { mediaType: target.result.media_type, source: target.result.source },
      signal
    )
  });
  const picks = useWorkListPicks(work);
  const allLists = listsQuery.data ?? [];
  const lists = allLists.filter((list) => list.kind !== "smart");
  const savedListIds = new Set(membershipQuery.data ?? []);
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
          {lists.map((list) => <AddToListOption
            added={picks.get(list.id) ?? savedListIds.has(list.id)}
            key={list.id}
            list={list}
            target={target}
          />)}
        </div>
      )}
      <DialogActions>
        <ActionButton data-dialog-close>{t("common.dialogFrame.close")}</ActionButton>
      </DialogActions>
    </DialogFrame>
  );
}

/**
 * A list in the dialog, holding the work as saved unless a change still on its way says otherwise. Its count is the
 * server's, read again once the change has landed.
 */
function AddToListOption({ added, list, target }: { added: boolean; list: MediaListSummary; target: AddToListTarget }) {
  const t = useT();
  const change = useListItemChange(list.id);
  const toggle = () => {
    if (added) change({ kind: "remove", work: target.kind === "library" ? target.work : target.result });
    else change(target.kind === "library" ? { kind: "library", work: target.work } : { kind: "catalog", result: target.result });
  };
  return (
    <article className={styles.addOption} role="listitem">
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
      <ActionButton size="compact" variant={added ? "secondary" : "primary"} onClick={toggle}>
        {!added && <FontAwesomeIcon icon={faPlus} />}
        {added ? t("lists.add.remove") : t("detail.catalog.add")}
      </ActionButton>
    </article>
  );
}
