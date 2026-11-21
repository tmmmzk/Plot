import { useT } from "../../i18n";
import { useDraggable } from "@dnd-kit/core";
import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";

import { getMediaList, listMediaLists } from "../../api/lists";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterGridFrame } from "../../components/poster/PosterLayout";
import { ActionButton, LoadingState, Notice, Select, TextInput } from "../../components/ui";
import { cx } from "../../lib/cx";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryRecord } from "../../types/library";
import { type BoardWork, libraryShelfGroups, listShelfGroup, type ShelfGrouping, type ShelfSort } from "./workShelfModel";
import { FoldSection } from "./FoldSection";
import styles from "./collage.module.css";

/** The library by status or type, or one of the user's lists. */
type ShelfView = ShelfGrouping | `list:${number}`;

/**
 * The library's or a list's works, filtered by title, to place on a board. Pressing a work adds it or takes it off,
 * dragging places it, and each group fills the empty cells in the order it shows.
 */
export function WorkShelf({ className, library, onFill, onToggle, placedKeys }: {
  className?: string;
  library: LibraryRecord[];
  onFill: (works: BoardWork[]) => void;
  onToggle: (work: BoardWork) => void;
  placedKeys: Set<string>;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ShelfView>("status");
  const [sort, setSort] = useState<ShelfSort>("score");
  const listId = view.startsWith("list:") ? Number(view.slice(5)) : null;
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const listQuery = useQuery({ queryKey: queryKeys.lists.detail(listId ?? undefined), queryFn: ({ signal }) => getMediaList(listId!, signal), enabled: listId !== null });
  const groups = useMemo(() => listId !== null
    ? listQuery.data ? [listShelfGroup(listQuery.data, query)] : []
    : libraryShelfGroups(t, library, view as ShelfGrouping, sort, query), [t, library, listId, listQuery.data, query, sort, view]);
  const term = query.trim();
  const grid = (works: BoardWork[]) => (
    <PosterGridFrame className={styles.shelfGrid} compact>
      {works.map((work) => <ShelfItem key={work.key} onToggle={onToggle} placed={placedKeys.has(work.key)} work={work} />)}
    </PosterGridFrame>
  );

  const fillButton = (works: BoardWork[]) => <ActionButton onClick={() => onFill(works)} size="compact">{t("tools.shelf.fill")}</ActionButton>;

  return (
    <section aria-label={t("common.posterCards.workList")} className={cx(styles.shelf, className)}>
      <TextInput aria-label={t("tools.shelf.search")} placeholder={t("lists.items.searchTitle")} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className={styles.shelfFilters}>
        <Select aria-label={t("tools.shelf.group")} value={view} onChange={(event) => setView(event.target.value as ShelfView)}>
          <option value="status">{t("tools.shelf.byStatus")}</option>
          <option value="type">{t("tools.shelf.byType")}</option>
          {!!listsQuery.data?.length && (
            <optgroup label={t("lists.view.title")}>
              {listsQuery.data.map((list) => <option key={list.id} value={`list:${list.id}`}>{list.title}</option>)}
            </optgroup>
          )}
        </Select>
        {listId === null && (
          <Select aria-label={t("tools.shelf.sort")} value={sort} onChange={(event) => setSort(event.target.value as ShelfSort)}>
            <option value="score">{t("tools.shelf.highestScore")}</option>
            <option value="recent">{t("tools.shelf.recent")}</option>
          </Select>
        )}
      </div>
      <div className={styles.shelfScroll}>
        {listId !== null && (listQuery.isPending ? <LoadingState label={t("app.loading.list")} />
          : listQuery.error && <Notice state="error">{listQuery.error.message}</Notice>)}
        {groups.map((group) => (
          <FoldSection action={group.works.length > 0 && fillButton(group.works)} count={group.works.length} key={group.key} title={group.label}>
            {group.works.length ? grid(group.works) : <Notice>{term ? t("tools.shelf.noMatches") : t("tools.shelf.emptyList")}</Notice>}
          </FoldSection>
        ))}
        {listId === null && !groups.length && !term && <Notice>{t("tools.shelf.emptyLibrary")}</Notice>}
        {listId === null && !groups.length && term && <Notice>{t("tools.shelf.noMatches")}</Notice>}
      </div>
    </section>
  );
}

function ShelfItem({ onToggle, placed, work }: { onToggle: (work: BoardWork) => void; placed: boolean; work: BoardWork }) {
  const t = useT();
  const id = useId();
  const { isDragging, listeners, setNodeRef } = useDraggable({ id: `shelf:${id}`, data: { work }, disabled: placed });
  return (
    <PosterCardSlot {...listeners} className={cx(styles.shelfItem, isDragging && styles.shelfItemDragging)} ref={setNodeRef}>
      <PosterButton label={placed ? t("lists.items.remove", { title: work.title }) : t("tools.shelf.add", { title: work.title })} onOpen={() => onToggle(work)} placeholder={t("lists.items.work")} posterUrl={work.posterUrl} selected={placed} title={work.title} />
    </PosterCardSlot>
  );
}
