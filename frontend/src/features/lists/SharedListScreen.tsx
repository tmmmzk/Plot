import { useT } from "../../i18n";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import { PosterPresentation, PosterGridFrame, PosterCardSlot, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { ActionButton, DocumentTitle, LoadingState, Notice, PageHeading, PageScreen } from "../../components/ui";
import { getCategoryLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibraryClassification } from "../../types/library";
import type { ItemSummary } from "../../types/media";
import styles from "./lists.module.css";

type SharedList = {
  title: string;
  description: string;
  shared_by: string;
  // The work summary without its source: the shared page opens no works.
  items: Array<Pick<ItemSummary, "title" | "media_type" | "release_year" | "images"> & { classification: LibraryClassification }>;
};

export default function SharedListScreen({ token }: { token: string }) {
  const t = useT();
  const query = useQuery({
    queryKey: queryKeys.sharedLists.detail(token),
    queryFn: ({ signal }) => apiFetch<SharedList>(`/api/shared-lists/${encodeURIComponent(token)}`, { signal, cache: "no-store" }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true
  });
  const head = <>
    <meta content="noindex, nofollow, noarchive" name="robots" />
    <meta content="no-referrer" name="referrer" />
    <DocumentTitle title={query.data?.title} />
  </>;
  if (query.isPending) {
    return <>{head}<LoadingState as="main" label="리스트를 불러오는 중입니다" screen /></>;
  }
  return <PageScreen as="main" className={styles.sharedPage}>
    {head}
    {query.error && <><Notice state="error">공유가 중단되었거나 리스트를 불러올 수 없습니다.</Notice><ActionButton onClick={() => void query.refetch()}>다시 시도</ActionButton></>}
    {query.data && !query.error && <>
      <div className={styles.sharedHeading}>
        <PageHeading title={query.data.title} subtitle={query.data.description || undefined} />
        <p className={styles.sharedOwner}>{query.data.shared_by} 님이 공유한 리스트</p>
      </div>
      {!query.data.items.length && <Notice>아직 추가한 작품이 없습니다.</Notice>}
      {!!query.data.items.length && <PosterGridFrame role="list">
        {query.data.items.map((item, index) => <PosterCardSlot key={index} role="listitem">
          <PosterPresentation placeholder={getCategoryLabel(t, item.classification.effective)} posterUrl={item.images.poster.url} title={item.title} />
          <PosterMetaRow><PosterSummary textOnly tooltip={[getCategoryLabel(t, item.classification.effective), item.release_year].filter(Boolean).join(" · ")}>{[getCategoryLabel(t, item.classification.effective), item.release_year].filter(Boolean).join(" · ")}</PosterSummary></PosterMetaRow>
        </PosterCardSlot>)}
      </PosterGridFrame>}
    </>}
  </PageScreen>;
}
