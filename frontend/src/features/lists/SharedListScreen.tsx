import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import { ActionButton, LoadingSpinner, Notice, OverflowText, PageHeading } from "../../components/ui";
import { PosterCardTitle } from "../../components/poster/PosterCards";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryClassification } from "../../types/library";
import type { ItemSummary } from "../../types/media";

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
  return <main className="sharedListPage pageScreen">
    {query.error && <><Notice state="error">공유가 중단되었거나 리스트를 불러올 수 없습니다.</Notice><ActionButton onClick={() => void query.refetch()}>다시 시도</ActionButton></>}
    {query.data && !query.error && <>
      <div className="sharedListHeading">
        <PageHeading title={query.data.title} subtitle={query.data.description || undefined} />
        <p className="sharedListOwner">{query.data.shared_by} 님이 공유한 리스트</p>
      </div>
      {!query.data.items.length && <Notice>아직 추가한 작품이 없습니다.</Notice>}
      {!!query.data.items.length && <div className="posterGrid" role="list">
        {query.data.items.map((item, index) => <article className="posterCardSlot" key={index} role="listitem">
          <div className="posterCard sharedListPoster">
            <span className="posterArtwork">{item.images.poster.url ? <img alt="" loading="lazy" src={item.images.poster.url} /> : <span className="posterPlaceholder">{getMediaTypeLabel(item.classification.effective)}</span>}</span>
            <PosterCardTitle title={item.title} />
          </div>
          <div className="posterMetaRow"><OverflowText className="posterSummary posterSummaryText" tooltip={[getMediaTypeLabel(item.classification.effective), item.release_year].filter(Boolean).join(" · ")}>{[getMediaTypeLabel(item.classification.effective), item.release_year].filter(Boolean).join(" · ")}</OverflowText></div>
        </article>)}
      </div>}
    </>}
  </main>;
}
