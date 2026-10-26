import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { getMediaList, listMediaLists } from "../../api/lists";
import { DialogActions } from "../../components/dialog/DialogActions";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Description, FormField, FormFieldGroup, Notice, SegmentedControl, Select } from "../../components/ui";
import { mediaTypes } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryRecord } from "../../types/library";
import type { MediaType } from "../../types/media";
import { type BoardWork, boardWorkFromLibrary, type LibraryFillSort, libraryWorks } from "./collageModel";
import styles from "./tools.module.css";

/** Fills the board's empty cells from one library type or one list, in that order. */
export function CollageFillDialog({ library, onClose, onFill }: {
  library: LibraryRecord[];
  onClose: () => void;
  onFill: (works: BoardWork[]) => { added: number; leftOver: number };
}) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const counts = new Map(mediaTypes.map((type) => [type.value, library.filter((row) => row.item.classification.effective === type.value).length]));
  const [source, setSource] = useState<"library" | "list">("library");
  const [mediaType, setMediaType] = useState<MediaType>(() => mediaTypes.find((type) => counts.get(type.value))?.value ?? "movie");
  const [sort, setSort] = useState<LibraryFillSort>("score");
  const [listId, setListId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal), enabled: source === "list" });
  const lists = listsQuery.data ?? [];
  const selectedListId = listId || (lists[0] ? String(lists[0].id) : "");

  const fill = async () => {
    setError("");
    let works: BoardWork[];
    if (source === "library") {
      works = libraryWorks(library, mediaType, sort);
    } else {
      setPending(true);
      try {
        const id = Number(selectedListId);
        const list = await client.fetchQuery({ queryKey: queryKeys.lists.detail(id), queryFn: ({ signal }) => getMediaList(id, signal) });
        works = list.items.map(boardWorkFromLibrary);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "리스트를 불러오지 못했습니다");
        return;
      } finally {
        setPending(false);
      }
    }
    if (!works.length) {
      setError("담을 작품이 없습니다");
      return;
    }
    const { added, leftOver } = onFill(works);
    if (!added) showToast(leftOver ? "빈 칸이 없습니다" : "새로 넣을 작품이 없습니다", "error");
    else showToast(leftOver ? `${added}개를 채웠습니다. 빈 칸이 모자라 ${leftOver}개는 넣지 못했습니다` : `${added}개를 채웠습니다`);
    onClose();
  };

  return (
    <DialogFrame className={styles.fillDialog} closeDisabled={pending} onClose={onClose} title="한 번에 채우기">
      <Description>빈 칸을 앞에서부터 채웁니다. 이미 담은 작품은 건너뜁니다.</Description>
      <SegmentedControl ariaLabel="가져올 곳" options={[{ label: "라이브러리", value: "library" }, { label: "리스트", value: "list" }]} value={source} onChange={setSource} />
      {source === "library" ? <>
        <FormField label="종류">
          {(id) => <Select id={id} value={mediaType} onChange={(event) => setMediaType(event.target.value as MediaType)}>
            {mediaTypes.map((type) => <option key={type.value} value={type.value}>{type.label} ({counts.get(type.value) ?? 0})</option>)}
          </Select>}
        </FormField>
        <FormFieldGroup label="순서">
          <SegmentedControl<LibraryFillSort> ariaLabel="순서" options={[{ label: "평점 높은 순", value: "score" }, { label: "최근 기록 순", value: "recent" }]} value={sort} onChange={setSort} />
        </FormFieldGroup>
      </> : listsQuery.isPending ? <Notice>리스트를 불러오는 중입니다</Notice> : listsQuery.error ? <Notice state="error">{listsQuery.error.message}</Notice> : !lists.length ? <Notice>리스트가 없습니다</Notice> : (
        <FormField label="리스트">
          {(id) => <Select id={id} value={selectedListId} onChange={(event) => setListId(event.target.value)}>
            {lists.map((list) => <option key={list.id} value={list.id}>{list.title} ({list.item_count})</option>)}
          </Select>}
        </FormField>
      )}
      {error && <Notice state="error">{error}</Notice>}
      <DialogActions>
        <ActionButton data-dialog-close disabled={pending}>취소</ActionButton>
        <ActionButton disabled={source === "list" && !selectedListId} loading={pending} loadingLabel="불러오는 중" onClick={() => void fill()} variant="primary">채우기</ActionButton>
      </DialogActions>
    </DialogFrame>
  );
}
