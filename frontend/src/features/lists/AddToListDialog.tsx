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

type AddToListTarget =
  | { kind: "library"; mediaId: number }
  | { kind: "catalog"; result: SearchResult };

export function AddToListDialog({ onClose, target }: {
  onClose: () => void;
  target: AddToListTarget;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const membershipQueryKey = target.kind === "library"
    ? queryKeys.lists.libraryMemberships(target.mediaId)
    : queryKeys.lists.catalogMemberships(target.result.provider_key, target.result.media_type, target.result.provider_id);
  const listsQuery = useQuery({
    queryKey: queryKeys.lists.all,
    queryFn: ({ signal }) => listMediaLists(signal)
  });
  const membershipQuery = useQuery({
    queryKey: membershipQueryKey,
    queryFn: ({ signal }) => target.kind === "library"
      ? listMediaListMemberships({ mediaId: target.mediaId }, signal)
      : listMediaListMemberships({
          mediaType: target.result.media_type,
          providerId: target.result.provider_id,
          providerKey: target.result.provider_key
        }, signal)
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
      showToast(`${updated.title}에 추가했습니다`);
    }
  });
  const allLists = listsQuery.data ?? [];
  const lists = allLists.filter((list) => list.kind !== "smart");
  const addedListIds = new Set(membershipQuery.data ?? []);
  const loading = listsQuery.isPending || membershipQuery.isPending;
  const loadError = listsQuery.error || membershipQuery.error;

  return (
    <DialogFrame className="addToListDialog" closeDisabled={addMutation.isPending} onClose={onClose} title="리스트에 추가">
      {loading && <div className="listDialogLoading"><LoadingSpinner label="리스트를 불러오는 중입니다" /></div>}
      {loadError && (
        <>
          <Notice state="error">{loadError.message}</Notice>
          <ActionButton onClick={() => {
            void listsQuery.refetch();
            void membershipQuery.refetch();
          }}>다시 시도</ActionButton>
        </>
      )}
      {!loading && !loadError && lists.length === 0 && (
        <Notice>{allLists.length
          ? "작품을 직접 담는 일반 리스트가 없습니다. 스마트 리스트는 조건으로만 채워집니다."
          : "만든 리스트가 없습니다. 리스트 화면에서 새 리스트를 먼저 만들어 주세요."}</Notice>
      )}
      {!loading && !loadError && lists.length > 0 && (
        <div className="addToListOptions" role="list">
          {lists.map((list) => {
            const added = addedListIds.has(list.id);
            const pending = addMutation.isPending && addMutation.variables === list.id;
            return (
              <article className="addToListOption" key={list.id} role="listitem">
                <div className="addToListCover">
                  {list.cover_url ? <img alt="" src={list.cover_url} style={{ objectPosition: `${list.cover_focus_x * 100}% ${list.cover_focus_y * 100}%` }} /> : <span aria-hidden="true" />}
                </div>
                <div className="addToListCopy">
                  <OverflowText as="strong" tooltip={list.title}>{list.title}</OverflowText>
                  <span>{list.item_count}개 항목</span>
                </div>
                <ActionButton
                  disabled={added || addMutation.isPending}
                  loading={pending}
                  loadingLabel="추가 중"
                  size="compact"
                  variant={added ? "secondary" : "primary"}
                  onClick={() => addMutation.mutate(list.id)}
                >
                  <FontAwesomeIcon icon={added ? faCheck : faPlus} />
                  {added ? "추가됨" : "추가"}
                </ActionButton>
              </article>
            );
          })}
        </div>
      )}
      {addMutation.error && <Notice state="error">{addMutation.error.message}</Notice>}
      <div className="dialogActions">
        <ActionButton data-dialog-close disabled={addMutation.isPending}>닫기</ActionButton>
      </div>
    </DialogFrame>
  );
}
