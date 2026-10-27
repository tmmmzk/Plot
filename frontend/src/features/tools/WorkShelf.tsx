import { faCheck } from "@fortawesome/free-solid-svg-icons";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";

import { getMediaList, listMediaLists } from "../../api/lists";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterGridFrame } from "../../components/poster/PosterLayout";
import { ActionButton, LoadingState, Notice, Select, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryRecord } from "../../types/library";
import { type BoardWork, libraryShelfGroups, listShelfGroup, type ShelfGrouping, type ShelfSort } from "./workShelfModel";
import { FoldSection } from "./FoldSection";
import styles from "./collage.module.css";

/** The drop target that takes a work off the board. */
export const shelfDropId = "shelf";
/** The library by status or type, or one of the user's lists. */
type ShelfView = ShelfGrouping | `list:${number}`;

/**
 * The library's or a list's works, filtered by title, to place on a board. Pressing a
 * work adds it or takes it off, dragging places it, and each group fills the empty cells in the order it shows.
 */
export function WorkShelf({ className, library, loadingLibrary, onFill, onToggle, placedKeys }: {
  className?: string;
  library: LibraryRecord[];
  loadingLibrary: boolean;
  onFill: (works: BoardWork[]) => void;
  onToggle: (work: BoardWork) => void;
  placedKeys: Set<string>;
}) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ShelfView>("status");
  const [sort, setSort] = useState<ShelfSort>("score");
  const { setNodeRef } = useDroppable({ id: shelfDropId });
  const listId = view.startsWith("list:") ? Number(view.slice(5)) : null;
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const listQuery = useQuery({ queryKey: queryKeys.lists.detail(listId ?? undefined), queryFn: ({ signal }) => getMediaList(listId!, signal), enabled: listId !== null });
  const groups = useMemo(() => listId !== null
    ? listQuery.data ? [listShelfGroup(listQuery.data, query)] : []
    : libraryShelfGroups(library, view as ShelfGrouping, sort, query), [library, listId, listQuery.data, query, sort, view]);
  const term = query.trim();
  const grid = (works: BoardWork[]) => (
    <PosterGridFrame className={styles.shelfGrid}>
      {works.map((work) => <ShelfItem key={work.key} onToggle={onToggle} placed={placedKeys.has(work.key)} work={work} />)}
    </PosterGridFrame>
  );

  const fillButton = (works: BoardWork[]) => <ActionButton onClick={() => onFill(works)} size="compact">채우기</ActionButton>;

  return (
    <section aria-label="작품 목록" className={cx(styles.shelf, className)} ref={setNodeRef}>
      <TextInput aria-label="작품 검색" placeholder="제목 검색" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className={styles.shelfFilters}>
        <Select aria-label="묶기" value={view} onChange={(event) => setView(event.target.value as ShelfView)}>
          <option value="status">상태별</option>
          <option value="type">종류별</option>
          {!!listsQuery.data?.length && (
            <optgroup label="리스트">
              {listsQuery.data.map((list) => <option key={list.id} value={`list:${list.id}`}>{list.title}</option>)}
            </optgroup>
          )}
        </Select>
        {listId === null && (
          <Select aria-label="순서" value={sort} onChange={(event) => setSort(event.target.value as ShelfSort)}>
            <option value="score">평점 높은 순</option>
            <option value="recent">최근 기록 순</option>
          </Select>
        )}
      </div>
      <div className={styles.shelfScroll}>
        {listId !== null ? listQuery.isPending ? <LoadingState label="리스트를 불러오는 중입니다" />
          : listQuery.error ? <Notice state="error">{listQuery.error.message}</Notice> : null
          : loadingLibrary ? <LoadingState label="라이브러리를 불러오는 중입니다" /> : null}
        {groups.map((group) => (
          <FoldSection action={group.works.length > 0 && fillButton(group.works)} count={group.works.length} key={group.key} title={group.label}>
            {group.works.length ? grid(group.works) : <Notice>{term ? "일치하는 작품이 없습니다" : "리스트에 작품이 없습니다"}</Notice>}
          </FoldSection>
        ))}
        {listId === null && !loadingLibrary && !groups.length && !term && <Notice>라이브러리에 작품이 없습니다.</Notice>}
        {listId === null && !loadingLibrary && !groups.length && term && <Notice>일치하는 작품이 없습니다</Notice>}
      </div>
    </section>
  );
}

function ShelfItem({ onToggle, placed, work }: { onToggle: (work: BoardWork) => void; placed: boolean; work: BoardWork }) {
  const id = useId();
  const { isDragging, listeners, setNodeRef } = useDraggable({ id: `shelf:${id}`, data: { work }, disabled: placed });
  return (
    <PosterCardSlot {...listeners} className={cx(styles.shelfItem, placed && styles.shelfItemPlaced, isDragging && styles.shelfItemDragging)} ref={setNodeRef}>
      <PosterButton label={placed ? `${work.title} 빼기` : `${work.title} 담기`} onOpen={() => onToggle(work)} placeholder="작품" posterUrl={work.posterUrl} title={work.title}>
        {placed && <span className={styles.shelfCheck}><FontAwesomeIcon icon={faCheck} /></span>}
      </PosterButton>
    </PosterCardSlot>
  );
}
