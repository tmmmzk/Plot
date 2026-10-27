import { faCheck, faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { searchMedia } from "../../api/catalog";
import { getMediaList, listMediaLists } from "../../api/lists";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterGridFrame } from "../../components/poster/PosterLayout";
import { ActionButton, LoadingState, Notice, PosterShelfSkeleton, Select, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { CLIENT_CACHE_TTL_MS } from "../../lib/cache";
import { cx } from "../../lib/cx";
import { workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { type BoardWork, boardWorkFromSearch, libraryShelfGroups, listShelfGroup, type ShelfGrouping, type ShelfSort } from "./collageModel";
import { FoldSection } from "./FoldSection";
import styles from "./tools.module.css";

/** The drop target that takes a work off the board. */
export const shelfDropId = "shelf";
/** The library by status or type, or one of the user's lists. */
type ShelfView = ShelfGrouping | `list:${number}`;
const shelfDragId = (work: BoardWork) => `shelf:${work.key}`;

/**
 * The library's or a list's works to place on a board; a title search can also look beyond the library. Pressing a
 * work adds it or takes it off, dragging places it, and each group fills the empty cells in the order it shows.
 */
export function WorkShelf({ className, library, loadingLibrary, onFill, onToggle, placedKeys, preferences }: {
  className?: string;
  library: LibraryRecord[];
  loadingLibrary: boolean;
  onFill: (works: BoardWork[]) => void;
  onToggle: (work: BoardWork) => void;
  placedKeys: Set<string>;
  preferences: UserPreferences;
}) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ShelfView>("status");
  const [sort, setSort] = useState<ShelfSort>("score");
  const [searchTerm, setSearchTerm] = useState("");
  const { setNodeRef } = useDroppable({ id: shelfDropId });
  const listId = view.startsWith("list:") ? Number(view.slice(5)) : null;
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const listQuery = useQuery({ queryKey: queryKeys.lists.detail(listId ?? undefined), queryFn: ({ signal }) => getMediaList(listId!, signal), enabled: listId !== null });
  const groups = useMemo(() => listId !== null
    ? listQuery.data ? [listShelfGroup(listQuery.data, query)] : []
    : libraryShelfGroups(library, view as ShelfGrouping, sort, query), [library, listId, listQuery.data, query, sort, view]);
  const term = query.trim();
  const searchQuery = useQuery({
    queryKey: queryKeys.tools.search(searchTerm, "", preferences.search_sources),
    queryFn: ({ signal }) => searchMedia(searchTerm, "", signal),
    enabled: !!searchTerm,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });
  const results = useMemo(() => {
    const seen = new Set<string>();
    return (searchQuery.data?.results ?? []).filter((result) => {
      const key = workKey(result);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(boardWorkFromSearch);
  }, [searchQuery.data]);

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
        {searchTerm && (
          <FoldSection action={!searchQuery.isFetching && results.length > 0 && fillButton(results)} count={searchQuery.isFetching ? undefined : results.length} title={`전체 검색: ${searchTerm}`}>
            {searchQuery.isFetching ? <PosterShelfSkeleton className={styles.shelfSkeleton} count={6} />
              : searchQuery.error ? <Notice state="error">{searchQuery.error.message}</Notice>
                : results.length ? grid(results) : <Notice>검색 결과가 없습니다</Notice>}
          </FoldSection>
        )}
        {listId !== null ? listQuery.isPending ? <LoadingState label="리스트를 불러오는 중입니다" />
          : listQuery.error ? <Notice state="error">{listQuery.error.message}</Notice> : null
          : loadingLibrary ? <LoadingState label="라이브러리를 불러오는 중입니다" /> : null}
        {groups.map((group) => (
          <FoldSection action={group.works.length > 0 && fillButton(group.works)} count={group.works.length} key={group.key} title={group.label}>{grid(group.works)}</FoldSection>
        ))}
        {listId === null && !loadingLibrary && !groups.length && !term && <Notice>라이브러리에 작품이 없습니다. 제목으로 검색해 찾을 수 있습니다.</Notice>}
        {term && term !== searchTerm && (
          <ActionButton className={styles.shelfSearch} onClick={() => setSearchTerm(term)} size="compact">
            <FontAwesomeIcon icon={faMagnifyingGlass} /> 전체 검색에서 ‘{term}’ 찾기
          </ActionButton>
        )}
      </div>
    </section>
  );
}

function ShelfItem({ onToggle, placed, work }: { onToggle: (work: BoardWork) => void; placed: boolean; work: BoardWork }) {
  const { isDragging, listeners, setNodeRef } = useDraggable({ id: shelfDragId(work), data: { work }, disabled: placed });
  return (
    <PosterCardSlot {...listeners} className={cx(styles.shelfItem, placed && styles.shelfItemPlaced, isDragging && styles.shelfItemDragging)} ref={setNodeRef}>
      <PosterButton label={placed ? `${work.title} 빼기` : `${work.title} 담기`} onOpen={() => onToggle(work)} placeholder="작품" posterUrl={work.posterUrl} title={work.title}>
        {placed && <span className={styles.shelfCheck}><FontAwesomeIcon icon={faCheck} /></span>}
      </PosterButton>
    </PosterCardSlot>
  );
}
