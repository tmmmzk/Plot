import { faCheck, faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { searchMedia } from "../../api/catalog";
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
import { type BoardWork, boardWorkFromSearch, type LibraryFillSort, libraryShelfGroups, type ShelfGrouping } from "./collageModel";
import { FoldSection } from "./FoldSection";
import styles from "./tools.module.css";

/** The drop target that takes a work off the board. */
export const shelfDropId = "shelf";
const shelfDragId = (work: BoardWork) => `shelf:${work.key}`;

/**
 * The library's works to place on a board; a title search can also look beyond the library. Pressing a work adds
 * it or takes it off; dragging places it.
 */
export function WorkShelf({ className, library, loadingLibrary, onFill, onToggle, placedKeys, preferences }: {
  className?: string;
  library: LibraryRecord[];
  loadingLibrary: boolean;
  onFill: () => void;
  onToggle: (work: BoardWork) => void;
  placedKeys: Set<string>;
  preferences: UserPreferences;
}) {
  const [query, setQuery] = useState("");
  const [grouping, setGrouping] = useState<ShelfGrouping>("status");
  const [sort, setSort] = useState<LibraryFillSort>("score");
  const [searchTerm, setSearchTerm] = useState("");
  const { setNodeRef } = useDroppable({ id: shelfDropId });
  const groups = useMemo(() => libraryShelfGroups(library, grouping, sort, query), [grouping, library, query, sort]);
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

  return (
    <section aria-label="작품 목록" className={cx(styles.shelf, className)} ref={setNodeRef}>
      <div className={styles.shelfTop}>
        <TextInput aria-label="작품 검색" placeholder="제목 검색" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        <ActionButton onClick={onFill}>한 번에 채우기</ActionButton>
      </div>
      <div className={styles.shelfFilters}>
        <Select aria-label="묶기" value={grouping} onChange={(event) => setGrouping(event.target.value as ShelfGrouping)}>
          <option value="status">상태별</option>
          <option value="type">종류별</option>
        </Select>
        <Select aria-label="순서" value={sort} onChange={(event) => setSort(event.target.value as LibraryFillSort)}>
          <option value="score">평점 높은 순</option>
          <option value="recent">최근 기록 순</option>
        </Select>
      </div>
      <div className={styles.shelfScroll}>
        {searchTerm && (
          <FoldSection count={searchQuery.isFetching ? undefined : results.length} title={`전체 검색: ${searchTerm}`}>
            {searchQuery.isFetching ? <PosterShelfSkeleton className={styles.shelfSkeleton} count={6} />
              : searchQuery.error ? <Notice state="error">{searchQuery.error.message}</Notice>
                : results.length ? grid(results) : <Notice>검색 결과가 없습니다</Notice>}
          </FoldSection>
        )}
        {loadingLibrary ? <LoadingState label="라이브러리를 불러오는 중입니다" />
          : groups.map((group) => <FoldSection count={group.works.length} key={group.key} title={group.label}>{grid(group.works)}</FoldSection>)}
        {!loadingLibrary && !groups.length && !term && <Notice>라이브러리에 작품이 없습니다. 제목으로 검색해 찾을 수 있습니다.</Notice>}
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
