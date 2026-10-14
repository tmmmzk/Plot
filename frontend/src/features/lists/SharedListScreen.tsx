import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import { PosterPresentation, PosterGridFrame, PosterCardSlot, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { ActionButton, LoadingSpinner, Notice, PageHeading } from "../../components/ui";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryClassification } from "../../types/library";
import type { ItemSummary } from "../../types/media";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";

type SharedList = {
  title: string;
  description: string;
  shared_by: string;
  // The work summary without its source: the shared page opens no works.
  items: Array<Pick<ItemSummary, "title" | "media_type" | "release_year" | "images"> & { classification: LibraryClassification }>;
};

export default function SharedListScreen({ token }: { token: string }) {
  const query = useQuery({
    queryKey: queryKeys.sharedLists.detail(token),
    queryFn: ({ signal }) => apiFetch<SharedList>(`/api/shared-lists/${encodeURIComponent(token)}`, { signal, cache: "no-store" }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true
  });
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots"; robots.content = "noindex, nofollow, noarchive";
    const referrer = document.createElement("meta");
    referrer.name = "referrer"; referrer.content = "no-referrer";
    document.head.append(robots, referrer);
    return () => { robots.remove(); referrer.remove(); };
  }, []);
  useEffect(() => {
    if (!query.data) return;
    const previousTitle = document.title;
    document.title = `${query.data.title} · Plot`;
    return () => { document.title = previousTitle; };
  }, [query.data]);
  if (query.isPending) {
    return <main className="screenCodeLoading"><LoadingSpinner label="리스트를 불러오는 중입니다" /></main>;
  }
  return <main className={cx(styles.sharedPage, "pageScreen")}>
    {query.error && <><Notice state="error">공유가 중단되었거나 리스트를 불러올 수 없습니다.</Notice><ActionButton onClick={() => void query.refetch()}>다시 시도</ActionButton></>}
    {query.data && !query.error && <>
      <div className={styles.sharedHeading}>
        <PageHeading title={query.data.title} subtitle={query.data.description || undefined} />
        <p className={styles.sharedOwner}>{query.data.shared_by} 님이 공유한 리스트</p>
      </div>
      {!query.data.items.length && <Notice>아직 추가한 작품이 없습니다.</Notice>}
      {!!query.data.items.length && <PosterGridFrame role="list">
        {query.data.items.map((item, index) => <PosterCardSlot key={index} role="listitem">
          <PosterPresentation placeholder={getMediaTypeLabel(item.classification.effective)} posterUrl={item.images.poster.url} title={item.title} />
          <PosterMetaRow><PosterSummary textOnly tooltip={[getMediaTypeLabel(item.classification.effective), item.release_year].filter(Boolean).join(" · ")}>{[getMediaTypeLabel(item.classification.effective), item.release_year].filter(Boolean).join(" · ")}</PosterSummary></PosterMetaRow>
        </PosterCardSlot>)}
      </PosterGridFrame>}
    </>}
  </main>;
}
