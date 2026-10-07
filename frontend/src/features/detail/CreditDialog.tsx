import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { getCatalogCredits } from "../../api/catalog";
import { ApiError } from "../../api/client";
import { getItemCredits } from "../../api/library";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { FadeScroll } from "../../components/scroll/FadeScroll";
import { ActionButton, Notice } from "../../components/ui";
import { CLIENT_CACHE_TTL_MS, MEDIA_GC_TIME_MS } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import type { CatalogCredits, CreditCollection, ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { characterSectionLabels, creditCountLabel, creditPageCards, type CreditCard } from "./characterPresentation";
import { CreditCardItem, CreditCardSkeleton, CreditDetailBody, useCreditDetail } from "./CreditDetail";

/** Where a work's whole list is read from: the stored credits of a library work, or a catalog work's details. */
export type CreditListSource =
  | { kind: "library"; mediaId: number }
  | { kind: "catalog"; result: Pick<SearchResult, "source" | "media_type"> };

/** What the dialog opens on: a rail's whole list, or one card's detail with no list behind it. */
export type CreditDialogOpening = { kind: CreditCard["kind"]; list: true } | { kind: CreditCard["kind"]; list: false; card: CreditCard };

const SEARCH_DELAY_MS = 300;
// A list another request is reading now is read once more after this long.
const COLLECTING_RETRY_MS = 2000;

const collectionOf = (kind: CreditCard["kind"]): CreditCollection => kind === "character" ? "characters" : "performers";

export function CreditDialog({ credits, onClose, onOpenRelated, opening, preferences, source }: {
  credits: CatalogCredits;
  onClose: () => void;
  onOpenRelated: (work: ItemSummary) => void;
  opening: CreditDialogOpening;
  preferences: UserPreferences;
  source: CreditListSource;
}) {
  const [card, setCard] = useState<CreditCard | null>(opening.list ? null : opening.card);
  const detailQuery = useCreditDetail(card);
  const labels = characterSectionLabels(opening.kind);
  const preview = opening.kind === "character" ? credits.characters : credits.performers;
  const title = card ? detailQuery.data?.name || card.entity.name : `${labels.heading} ${creditCountLabel(preview)}`;
  const detail = card && <CreditDetailBody card={card} detailQuery={detailQuery} onOpenRelated={onOpenRelated} preferences={preferences} />;
  if (!opening.list) {
    return <DialogFrame className="characterDetailDialog" onClose={onClose} title={title}>{detail}</DialogFrame>;
  }
  return <DialogFrame className="creditListDialog" onBack={card ? () => setCard(null) : undefined} onClose={onClose} stage={card ? "detail" : "list"} title={title}>
    <CreditList
      collection={collectionOf(opening.kind)}
      hidden={!!card}
      kind={opening.kind}
      onSelect={(selected) => {
        // The card is hidden with the list, so focus starts over in the detail step.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        setCard(selected);
      }}
      preferences={preferences}
      previewCoverage={preview.coverage}
      source={source}
    />
    {card && <FadeScroll className="creditDetailScroll" contentKey={detailQuery.status} frameClassName="creditDetailFrame">{detail}</FadeScroll>}
  </DialogFrame>;
}

function CreditList({ collection, hidden, kind, onSelect, preferences, previewCoverage, source }: {
  collection: CreditCollection;
  /** The detail step covers the list; it stays mounted so its scroll, search and pages are kept. */
  hidden: boolean;
  kind: CreditCard["kind"];
  onSelect: (card: CreditCard) => void;
  preferences: UserPreferences;
  previewCoverage: string;
  source: CreditListSource;
}) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input]);

  const queryKey = source.kind === "library"
    ? queryKeys.library.credits(source.mediaId, collection, query)
    : queryKeys.providers.catalogCredits(source.result.source.provider, source.result.source.id, source.result.media_type, collection, query);
  const list = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => source.kind === "library"
      ? getItemCredits(source.mediaId, collection, pageParam, query, signal)
      : getCatalogCredits(source.result, collection, pageParam, query, signal),
    initialPageParam: "",
    getNextPageParam: (page) => page.next ?? undefined,
    // A new search keeps the cards found so far until its own first page arrives.
    placeholderData: keepPreviousData,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: MEDIA_GC_TIME_MS
  });
  const pages = list.data?.pages ?? [];
  const cards = creditPageCards(kind, pages, preferences.show_voice_actor_info);
  const state = pages[0]?.state;
  const searching = list.isPlaceholderData;

  // A 400 means the list changed since the last page, so it is read again from its start.
  const listChanged = list.error instanceof ApiError && list.error.status === 400;
  useEffect(() => {
    // Resetting clears the error, so this runs once for each change.
    if (listChanged) void queryClient.resetQueries({ queryKey, exact: true });
  }, [listChanged, queryClient, queryKey]);

  const { refetch } = list;
  const retried = useRef(false);
  useEffect(() => {
    if (state !== "collecting" || retried.current) return;
    retried.current = true;
    const timer = window.setTimeout(() => void refetch(), COLLECTING_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [refetch, state]);

  // Opening a library work's list may have read the rest of it, so the rail's count is read again.
  const libraryMediaId = source.kind === "library" ? source.mediaId : null;
  const readWhole = libraryMediaId !== null && previewCoverage !== "complete" && state === "complete";
  useEffect(() => {
    if (readWhole && libraryMediaId !== null) void queryClient.invalidateQueries({ queryKey: queryKeys.library.item(libraryMediaId) });
  }, [libraryMediaId, queryClient, readWhole]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // The cards of a new search start from the top once they replace the previous ones.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [query]);

  const { fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = list;
  // Every page shown leaves the end in view or not; a new observer reads it again, so pages whose cards
  // are all hidden by a setting are followed by the next one. The previous search's pages are only shown
  // while the new one loads; their cursor belongs to the other search.
  useEffect(() => {
    const root = scrollRef.current;
    const target = sentinelRef.current;
    if (hidden || searching || !root || !target || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage();
    }, { root, rootMargin: "240px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, hidden, isFetchNextPageError, isFetchingNextPage, pages.length, searching]);

  // Hidden behind a detail, the list keeps its place and gives focus back to the card that was opened.
  const savedScroll = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    if (hidden) return;
    scroll.scrollTop = savedScroll.current;
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    opener.current = null;
  }, [hidden]);

  const labels = characterSectionLabels(kind);
  const firstLoad = list.isPending || listChanged;
  return <div className="creditListBody" hidden={hidden}>
    <input
      aria-label={`${labels.itemLabel} 이름 검색`}
      className="formControl"
      onChange={(event) => setInput(event.target.value)}
      placeholder={state === "collecting" || state === "limited" ? "지금까지 받은 목록에서 이름 검색" : "이름 검색"}
      type="search"
      value={input}
    />
    {state === "limited" && <Notice>{source.kind === "catalog" ? "라이브러리에 추가하면 전체를 볼 수 있어요." : "제공처에서 받아 온 만큼만 보여요."}</Notice>}
    <FadeScroll className="creditListScroll" contentKey={cards.length} frameClassName="creditListFrame" scrollRef={scrollRef}>
      {list.error && !listChanged && !pages.length
        ? <div className="creditListError"><Notice state="error">{list.error.message}</Notice><ActionButton size="compact" onClick={() => void refetch()}>다시 시도</ActionButton></div>
        : <div aria-busy={firstLoad || searching || isFetchingNextPage || undefined} aria-label={labels.itemLabel} className="creditGrid" role="list">
          {firstLoad
            ? Array.from({ length: 8 }, (_, index) => <CreditCardSkeleton key={index} />)
            : cards.map((card, index) => <div key={index} role="listitem">
              <CreditCardItem card={card} preferences={preferences} onOpen={(opened, element) => {
                savedScroll.current = scrollRef.current?.scrollTop ?? 0;
                opener.current = element;
                onSelect(opened);
              }} />
            </div>)}
          {!firstLoad && (isFetchingNextPage || state === "collecting") && Array.from({ length: 3 }, (_, index) => <CreditCardSkeleton key={`more-${index}`} />)}
        </div>}
      {!firstLoad && !searching && !list.error && !cards.length && !hasNextPage && <Notice>{query ? "찾는 이름이 없습니다." : `${labels.itemLabel} 정보가 없습니다.`}</Notice>}
      {isFetchNextPageError && !listChanged && <div className="creditListError"><Notice state="error">{list.error?.message || "목록을 더 불러오지 못했습니다"}</Notice><ActionButton size="compact" onClick={() => void fetchNextPage()}>다시 불러오기</ActionButton></div>}
      <div aria-hidden="true" className="creditListEnd" ref={sentinelRef} />
    </FadeScroll>
  </div>;
}
