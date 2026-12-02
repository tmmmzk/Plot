import { useT } from "../../i18n";
import type { Ref } from "react";
import { useQuery } from "@tanstack/react-query";

import { ApiError } from "../../api/client";
import { getMediaList } from "../../api/lists";
import { PosterShelfFrame } from "../../components/poster/PosterLayout";
import { PosterShelfSkeleton } from "../../components/poster/PosterSkeleton";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { LoadError, Notice } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";
import type { ListHomeSection } from "../../types/preferences";
import { ListPosterCard } from "../lists/ListViews";
import { SmartListMark } from "../lists/SmartListMark";
import { type ListItemOpeners, openListItem } from "../lists/openListItem";

/**
 * A list on the home, read-only: its first works in the list's own order, opening as they do in the list.
 * It shares the list screen's cache, so record and list changes reach it the way they reach that screen.
 */
export function HomeListSection({ className, onOpenCatalog, onOpenWork, ref, section }: ListItemOpeners & { className?: string; ref?: Ref<HTMLElement>; section: ListHomeSection }) {
  const t = useT();
  const listQuery = useQuery({
    queryKey: queryKeys.lists.detail(section.list_id),
    queryFn: ({ signal }) => getMediaList(section.list_id, signal)
  });

  if (listQuery.isPending) {
    return <PosterShelfSkeleton className={className} ref={ref} />;
  }
  // Deleted elsewhere: the preferences, refetched, no longer hold the section.
  if (listQuery.error instanceof ApiError && listQuery.error.status === 404) return null;
  if (listQuery.isError) {
    return (
      <PosterShelfFrame className={className} ref={ref}>
        <h2>{t("lists.view.title")}</h2>
        <LoadError message={listQuery.error.message} onRetry={() => void listQuery.refetch()} />
      </PosterShelfFrame>
    );
  }

  const list = listQuery.data;
  const items = list.items.slice(0, section.limit);
  // A smart list fills itself, so its works come and go as records change.
  const heading = <h2>{list.title}{list.kind === "smart" && <SmartListMark />}</h2>;
  return (
    <PosterShelfFrame className={className} ref={ref}>
      {!items.length && heading}
      {!items.length && <Notice>{t("home.list.empty")}</Notice>}
      {!!items.length && (
        <DragScrollRail heading={heading} itemCount={items.length} label={list.title} variant="poster">
          {items.map((item) => (
            <ListPosterCard inRail item={item} key={item.id} onOpen={() => openListItem(item, { onOpenCatalog, onOpenWork })} />
          ))}
        </DragScrollRail>
      )}
    </PosterShelfFrame>
  );
}
