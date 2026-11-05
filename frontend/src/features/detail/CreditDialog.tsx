import { useT } from "../../i18n";
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { getCatalogCredits } from "../../api/catalog";
import { ApiError } from "../../api/client";
import { getItemCredits } from "../../api/library";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { FadeScroll } from "../../components/scroll/FadeScroll";
import { ActionButton, Notice, TextInput } from "../../components/ui";
import { CLIENT_CACHE_TTL_MS, MEDIA_GC_TIME_MS } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import type { CreditCollection, ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { characterSectionLabels, creditPageCards, type CreditCard } from "./characterPresentation";
import { CreditCardItem, CreditCardSkeleton, CreditDetailBody, useCreditDetail } from "./CreditDetail";
import characterStyles from "./character-detail.module.css";

/** Where a work's whole list is read from: the stored credits of a library work, or a catalog work's details. */
export type CreditListSource =
  // A group (a TV season) lists that season's own cast.
  | { kind: "library"; mediaId: number; work: SearchResult["source"]; group?: string }
  | { kind: "catalog"; result: Pick<SearchResult, "source" | "media_type">; group?: string };

/** What the dialog opens on: a rail's whole list, or one card's detail with no list behind it. */
export type CreditDialogOpening = { kind: CreditCard["kind"]; list: true } | { kind: CreditCard["kind"]; list: false; card: CreditCard };

const SEARCH_DELAY_MS = 300;

const collectionOf = (kind: CreditCard["kind"]): CreditCollection => kind === "character" ? "characters" : "performers";

export function CreditDialog({ onClose, onOpenRelated, opening, preferences, source }: {
  onClose: () => void;
  onOpenRelated: (work: ItemSummary) => void;
  opening: CreditDialogOpening;
  preferences: UserPreferences;
  source: CreditListSource;
}) {
  const t = useT();
  const [card, setCard] = useState<CreditCard | null>(opening.list ? null : opening.card);
  const detailQuery = useCreditDetail(card);
  const labels = characterSectionLabels(t, opening.kind);
  const title = card ? detailQuery.data?.name || card.entity.name : labels.heading;
  const detail = card && <CreditDetailBody card={card} detailQuery={detailQuery} onOpenRelated={onOpenRelated} preferences={preferences} />;
  if (!opening.list) {
    return <DialogFrame className={characterStyles.detailDialog} onClose={onClose} title={title}>{detail}</DialogFrame>;
  }
  // The list keeps a fixed height so searching and reading on do not resize it; a detail is drawn as when
  // a rail card opens it.
  return <DialogFrame className={card ? characterStyles.detailDialog : characterStyles.listDialog} onBack={card ? () => setCard(null) : undefined} onClose={onClose} stage={card ? "detail" : "list"} title={title}>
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
      source={source}
    />
    {detail}
  </DialogFrame>;
}

function CreditList({ collection, hidden, kind, onSelect, preferences, source }: {
  collection: CreditCollection;
  /** The detail step covers the list; it stays mounted so its scroll, search and pages are kept. */
  hidden: boolean;
  kind: CreditCard["kind"];
  onSelect: (card: CreditCard) => void;
  preferences: UserPreferences;
  source: CreditListSource;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input]);

  const queryKey = source.kind === "library"
    ? queryKeys.library.credits(source.mediaId, collection, query, source.group)
    : queryKeys.providers.catalogCredits(source.result.source.provider, source.result.source.id, source.result.media_type, collection, query, source.group);
  const list = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => source.kind === "library"
      ? getItemCredits(source.mediaId, collection, pageParam, query, signal, source.group)
      : getCatalogCredits(source.result, collection, pageParam, query, signal, source.group),
    initialPageParam: "",
    getNextPageParam: (page) => page.next ?? undefined,
    // A new search keeps the cards found so far until its own first page arrives.
    placeholderData: keepPreviousData,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: MEDIA_GC_TIME_MS
  });
  const pages = list.data?.pages ?? [];
  const cards = creditPageCards(kind, pages, preferences.show_voice_actor_info);
  const searching = list.isPlaceholderData;

  // A 400 means the list changed since the last page, so it is read again from its start.
  const listChanged = list.error instanceof ApiError && list.error.status === 400;
  useEffect(() => {
    // Resetting clears the error, so this runs once for each change.
    if (listChanged) void queryClient.resetQueries({ queryKey, exact: true });
  }, [listChanged, queryClient, queryKey]);

  const { refetch } = list;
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

  const labels = characterSectionLabels(t, kind);
  const firstLoad = list.isPending || listChanged;
  return <div className={characterStyles.listBody} hidden={hidden}>
    <TextInput
      aria-label={t("detail.credits.searchLabel", { label: labels.itemLabel })}
      onChange={(event) => setInput(event.target.value)}
      placeholder={t("detail.credits.searchPlaceholder")}
      type="search"
      value={input}
    />
    <FadeScroll className={characterStyles.listScroll} contentKey={cards.length} frameClassName={characterStyles.listFrame} scrollRef={scrollRef}>
      {list.error && !listChanged && !pages.length
        ? <div className={characterStyles.listError}><Notice state="error">{list.error.message}</Notice><ActionButton size="compact" onClick={() => void refetch()}>{t("detail.retry")}</ActionButton></div>
        : <div aria-busy={firstLoad || searching || isFetchingNextPage || undefined} aria-label={labels.itemLabel} className={characterStyles.grid} role="list">
          {firstLoad
            ? Array.from({ length: 8 }, (_, index) => <CreditCardSkeleton key={index} />)
            : cards.map((card, index) => <div key={index} role="listitem">
              <CreditCardItem card={card} preferences={preferences} onOpen={(opened, element) => {
                savedScroll.current = scrollRef.current?.scrollTop ?? 0;
                opener.current = element;
                onSelect(opened);
              }} />
            </div>)}
          {!firstLoad && isFetchingNextPage && Array.from({ length: 3 }, (_, index) => <CreditCardSkeleton key={`more-${index}`} />)}
        </div>}
      {!firstLoad && !searching && !list.error && !cards.length && !hasNextPage && <Notice>{query ? t("detail.credits.noSearchResults") : t("detail.credits.noInformation", { label: labels.itemLabel })}</Notice>}
      {isFetchNextPageError && !listChanged && <div className={characterStyles.listError}><Notice state="error">{list.error?.message || t("detail.credits.loadMoreFailed")}</Notice><ActionButton size="compact" onClick={() => void fetchNextPage()}>{t("detail.credits.reload")}</ActionButton></div>}
      <div aria-hidden="true" className={characterStyles.listEnd} ref={sentinelRef} />
    </FadeScroll>
  </div>;
}
