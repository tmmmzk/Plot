import { faCheck, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../../components/ui/FontAwesomeIcon";
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listAuthPosters, listRankedAuthPosters, searchAuthPosters, updateAuthPosters } from "../../../api/admin";
import { AUTH_POSTER_RANKING_CACHE_TTL_MS } from "../../../lib/cache";
import { queryKeys } from "../../../lib/queryKeys";
import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { useDragScroll } from "../../../components/scroll/useDragScroll";
import type { AuthPoster } from "../../../types/auth";
import { ActionButton, AuthPosterPickerSkeleton, AuthPostersSkeleton, Notice, OverflowText, SegmentedControl, SettingsSection, Tooltip } from "../../../components/ui";

const MAX_AUTH_POSTERS = 30;
type PosterSource = "search" | "popular";

function posterKey(poster: Pick<AuthPoster, "media_type" | "tmdb_id">) {
  return `${poster.media_type}:${poster.tmdb_id}`;
}

function posterLabel(poster: AuthPoster) {
  return `${poster.title} (${poster.media_type === "movie" ? "영화" : "TV"}${poster.year ? ` · ${poster.year}` : ""})`;
}

function mergePosters(current: AuthPoster[], additions: AuthPoster[]) {
  const merged = [...current];
  const keys = new Set(current.map(posterKey));
  for (const poster of additions) {
    const key = posterKey(poster);
    if (!keys.has(key) && merged.length < MAX_AUTH_POSTERS) {
      keys.add(key);
      merged.push(poster);
    }
  }
  return merged;
}

function samePosterList(left: AuthPoster[], right: AuthPoster[]) {
  return left.length === right.length && left.every((poster, index) => posterKey(poster) === posterKey(right[index]));
}

function PosterPreview({ poster, selected = false }: { poster: AuthPoster; selected?: boolean }) {
  return (
    <article className="authPosterPreview">
      <span className="authPosterArtwork">
        <img alt="" decoding="async" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
        {selected && <span aria-hidden="true" className="authPosterSelectionMark"><FontAwesomeIcon icon={faCheck} /></span>}
      </span>
      <span className="authPosterPreviewCopy">
        <OverflowText as="strong" tooltip={poster.title}>{poster.title}</OverflowText>
        <span>{poster.media_type === "movie" ? "영화" : "TV"}{poster.year ? ` · ${poster.year}` : ""}</span>
      </span>
    </article>
  );
}

function PosterPickerScroll({ children, itemCount, label }: { children: ReactNode; itemCount: number; label: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ up: false, down: false });

  const updateEdges = () => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const maxScroll = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    setEdges({ up: scroll.scrollTop > 2, down: scroll.scrollTop < maxScroll - 2 });
  };

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(scroll);
    Array.from(scroll.children).forEach((child) => observer.observe(child));
    updateEdges();
    return () => observer.disconnect();
  }, [itemCount]);

  return (
    <div className="authPosterPickerFrame">
      <div
        aria-label={label}
        className="authPosterPickerResults"
        onScroll={updateEdges}
        ref={scrollRef}
        role="region"
        tabIndex={0}
      >
        {children}
      </div>
      <span aria-hidden="true" className="authPosterPickerFade isTop" style={{ opacity: edges.up ? 1 : 0 }} />
      <span aria-hidden="true" className="authPosterPickerFade isBottom" style={{ opacity: edges.down ? 1 : 0 }} />
    </div>
  );
}

function PosterPickerGrid({
  onToggle,
  posters,
  selected
}: {
  onToggle: (poster: AuthPoster) => void;
  posters: AuthPoster[];
  selected: AuthPoster[];
}) {
  const selectedKeys = useMemo(() => new Set(selected.map(posterKey)), [selected]);
  const full = selected.length >= MAX_AUTH_POSTERS;

  return (
    <div className="authPosterPickerGrid">
      {posters.map((poster) => {
        const key = posterKey(poster);
        const active = selectedKeys.has(key);
        const disabled = !active && full;
        const actionLabel = active ? "선택 해제" : "선택";
        return (
          <button
            aria-label={`${posterLabel(poster)} · ${actionLabel}`}
            aria-pressed={active}
            className="authPosterPickerChoice"
            disabled={disabled}
            key={key}
            onClick={() => onToggle(poster)}
            title={actionLabel}
            type="button"
          >
            <PosterPreview poster={poster} selected={active} />
          </button>
        );
      })}
    </div>
  );
}

export function AuthPosterSelectionPile({ posters, onRemove }: {
  posters: AuthPoster[];
  onRemove: (poster: AuthPoster) => void;
}) {
  const pileRef = useRef<HTMLUListElement>(null);
  const pendingFocusSlot = useRef<number | null>(null);
  const { dragging, dragProps } = useDragScroll<HTMLUListElement>();
  const previousCount = useRef(posters.length);
  const [edges, setEdges] = useState({ left: false, right: false });
  const updateEdges = () => {
    const pile = pileRef.current;
    if (!pile) return;
    const left = pile.scrollLeft > 2;
    const right = pile.scrollWidth - pile.clientWidth - pile.scrollLeft > 2;
    setEdges((current) => current.left === left && current.right === right ? current : { left, right });
  };
  const [rendered, setRendered] = useState({ source: posters, items: posters.map((poster, slot) => ({ poster, slot })) });

  // Retain each departing card at its last position while it fades out.
  if (rendered.source !== posters) {
    const active = new Set(posters.map(posterKey));
    setRendered({
      source: posters,
      items: [
        ...posters.map((poster, slot) => ({ poster, slot })),
        ...rendered.items.filter(({ poster }) => !active.has(posterKey(poster)))
      ]
    });
  }

  useEffect(() => {
    if (posters.length > previousCount.current) {
      const pile = pileRef.current;
      pile?.scrollTo({ left: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
    previousCount.current = posters.length;
  }, [posters.length]);

  useLayoutEffect(() => {
    const slot = pendingFocusSlot.current;
    const pile = pileRef.current;
    if (slot === null || !pile) return;
    pendingFocusSlot.current = null;
    const buttons = pile.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    (buttons[Math.min(slot, buttons.length - 1)] ?? pile).focus();
  }, [posters]);

  useLayoutEffect(() => {
    const pile = pileRef.current;
    if (!pile) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(pile);
    updateEdges();
    return () => observer.disconnect();
  }, [posters.length, rendered.items.length]);

  return (
    <div className={`authPosterPileFrame${edges.left ? " hasLeft" : ""}${edges.right ? " hasRight" : ""}`}>
      <ul
        {...dragProps}
        aria-label="담은 포스터"
        className={`authPosterSelectionPile${dragging ? " isDragging" : ""}`}
        ref={pileRef}
        tabIndex={-1}
        style={{ "--poster-count": posters.length } as CSSProperties}
        onScroll={updateEdges}
        onTransitionEnd={updateEdges}
      >
        {rendered.items.map(({ poster, slot }) => {
          const key = posterKey(poster);
          const leaving = !posters.some((item) => posterKey(item) === key);
          return (
            <li
              aria-hidden={leaving || undefined}
              className={leaving ? "isLeaving" : undefined}
              key={key}
              onAnimationEnd={(event) => {
                if (event.target !== event.currentTarget || !leaving) return;
                setRendered((current) => ({ ...current, items: current.items.filter((item) => posterKey(item.poster) !== key) }));
              }}
              style={{ "--poster-slot": slot, "--poster-tilt": `${((poster.tmdb_id * 7) % 13 - 6) * 0.35}deg` } as CSSProperties}
            >
              <Tooltip content={posterLabel(poster)} disabled={leaving || dragging}>
                {(trigger) => (
                  <button
                    {...trigger}
                    aria-label={`${posterLabel(poster)} 선택 해제`}
                    disabled={leaving}
                    onClick={(event) => {
                      if (document.activeElement === event.currentTarget) pendingFocusSlot.current = slot;
                      onRemove(poster);
                    }}
                    type="button"
                  >
                    <img alt="" onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
                  </button>
                )}
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AddPosterDialog({
  onApply,
  onClose,
  selected
}: {
  onApply: (posters: AuthPoster[]) => void;
  onClose: () => void;
  selected: AuthPoster[];
}) {
  const [source, setSource] = useState<PosterSource>("search");
  const [query, setQuery] = useState("");
  const [searchMediaType, setSearchMediaType] = useState<"movie" | "tv" | "">("");
  const [selection, setSelection] = useState<AuthPoster[]>(selected);
  const searchMutation = useMutation({ mutationFn: () => searchAuthPosters(query.trim(), searchMediaType) });
  const rankingQuery = useQuery({
    queryKey: queryKeys.authPosters.ranking("mixed"),
    queryFn: listRankedAuthPosters,
    enabled: source === "popular",
    retry: false,
    staleTime: AUTH_POSTER_RANKING_CACHE_TTL_MS,
    gcTime: AUTH_POSTER_RANKING_CACHE_TTL_MS
  });
  const ranked = rankingQuery.data;
  const allPopularPosters = useMemo(
    () => mergePosters(selection, ranked ?? []),
    [ranked, selection]
  );
  const selectionChanged = !samePosterList(selection, selected);
  const allPopularSelectionChanged = !samePosterList(allPopularPosters, selected);

  const changeSource = (nextSource: PosterSource) => {
    setSource(nextSource);
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    searchMutation.mutate();
  };
  const togglePoster = (poster: AuthPoster) => {
    setSelection((current) => {
      const key = posterKey(poster);
      return current.some((item) => posterKey(item) === key)
        ? current.filter((item) => posterKey(item) !== key)
        : current.length < MAX_AUTH_POSTERS ? [poster, ...current] : current;
    });
  };
  const applyAndClose = (posters: AuthPoster[]) => {
    onApply(posters);
    onClose();
  };

  return (
    <DialogFrame className="authPosterPickerDialog" onClose={onClose} title="포스터 선택">
      <SegmentedControl
        ariaLabel="포스터 선택 방식"
        className="authPosterSourceSwitch"
        onChange={changeSource}
        options={[
          { label: "검색", value: "search" },
          { label: "인기 순위", value: "popular" }
        ]}
        value={source}
      />

      <div className="authPosterDialogBody">
        {source === "search" && (
          <>
            <form aria-busy={searchMutation.isPending} className="authPosterSearchForm" onSubmit={submitSearch}>
              <input
                aria-label="작품 제목"
                autoFocus
                className="formControl"
                enterKeyHint="search"
                inputMode="search"
                maxLength={200}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="영화 또는 TV 제목"
                type="search"
                value={query}
              />
              <select
                aria-label="검색 분류"
                className="formControl authPosterSearchScope"
                onChange={(event) => setSearchMediaType(event.target.value as "movie" | "tv" | "")}
                value={searchMediaType}
              >
                <option value="">전체</option>
                <option value="movie">영화</option>
                <option value="tv">TV</option>
              </select>
            </form>

            {searchMutation.error && <Notice state="error">{searchMutation.error.message}</Notice>}
            {searchMutation.data && !searchMutation.data.length && <p className="authPosterEmpty">포스터가 있는 검색 결과가 없습니다.</p>}
            {!!searchMutation.data?.length && (
              <PosterPickerScroll itemCount={searchMutation.data.length} label="포스터 검색 결과">
                <div className="authPosterResultHeading">
                  <strong>검색 결과</strong>
                  <span>{searchMutation.data.length}개</span>
                </div>
                <PosterPickerGrid onToggle={togglePoster} posters={searchMutation.data} selected={selection} />
              </PosterPickerScroll>
            )}
          </>
        )}

        {source === "popular" && (
          <>
            {rankingQuery.isLoading && (
              <PosterPickerScroll itemCount={12} label="인기 포스터 불러오는 중">
                <AuthPosterPickerSkeleton />
              </PosterPickerScroll>
            )}
            {rankingQuery.error && (
              <div className="authPosterLoadError">
                <Notice state="error">{rankingQuery.error.message}</Notice>
                <ActionButton onClick={() => rankingQuery.refetch()} size="compact">다시 시도</ActionButton>
              </div>
            )}
            {!!ranked?.length && (
              <PosterPickerScroll itemCount={ranked.length} label="인기 포스터 목록">
                <PosterPickerGrid onToggle={togglePoster} posters={ranked} selected={selection} />
              </PosterPickerScroll>
            )}
          </>
        )}
      </div>

      <div className="authPosterDialogActions">
        <AuthPosterSelectionPile posters={selection} onRemove={togglePoster} />
        <div className="authPosterCommitRow">
          <span className="authPosterSelectionCount">{selection.length} / {MAX_AUTH_POSTERS}</span>
          <div className="authPosterCommitButtons">
            {source === "popular" && !!ranked?.length && (
              <ActionButton disabled={!allPopularSelectionChanged} onClick={() => applyAndClose(allPopularPosters)} size="compact">전체 선택</ActionButton>
            )}
            <ActionButton
              disabled={!selectionChanged}
              onClick={() => applyAndClose(selection)}
              variant="primary"
            >
              선택 완료
            </ActionButton>
          </div>
        </div>
      </div>
    </DialogFrame>
  );
}

function SelectedPosterGrid({ managing, pending, onRemove, posters }: {
  managing: boolean;
  pending: boolean;
  onRemove: (poster: AuthPoster) => void;
  posters: AuthPoster[];
}) {
  return (
    <div className={`authPosterSelectedGrid${managing ? " isManaging" : ""}`}>
      {posters.map((poster) => (
        <span className="authPosterSelectedItem" key={posterKey(poster)} title={poster.title}>
          <img alt={managing ? "" : poster.title} onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
          <button
            aria-hidden={!managing}
            aria-label={`${posterLabel(poster)} · 제거`}
            className="authPosterRemove"
            disabled={!managing || pending}
            onClick={() => onRemove(poster)}
            title={`${poster.title} 제거`}
            type="button"
          >
            <span aria-hidden="true"><FontAwesomeIcon icon={faXmark} /></span>
          </button>
        </span>
      ))}
    </div>
  );
}

export default function AuthPosterSettings() {
  const queryClient = useQueryClient();
  const selectedQuery = useQuery({ queryKey: queryKeys.authPosters.admin, queryFn: listAuthPosters });
  const [managing, setManaging] = useState(false);
  const [draftPosters, setDraftPosters] = useState<AuthPoster[] | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const saveMutation = useMutation({
    mutationFn: updateAuthPosters,
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.authPosters.admin, updated);
      setDraftPosters(null);
      setManaging(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.authPosters.public });
    }
  });
  const savedPosters = selectedQuery.data ?? [];
  const posters = draftPosters ?? savedPosters;
  const changed = !samePosterList(posters, savedPosters);

  const startManaging = () => {
    saveMutation.reset();
    setDraftPosters(savedPosters.map((poster) => ({ ...poster })));
    setManaging(true);
  };
  const cancelManaging = () => {
    setDraftPosters(null);
    setManaging(false);
    saveMutation.reset();
  };
  const openAddDialog = () => {
    setAddDialogOpen(true);
  };
  const applyPosters = (nextPosters: AuthPoster[]) => {
    setDraftPosters(nextPosters);
  };
  const removePoster = (poster: AuthPoster) => {
    setDraftPosters(posters.filter((item) => posterKey(item) !== posterKey(poster)));
  };
  const clearPosters = () => {
    setDraftPosters([]);
  };

  return (
    <>
      <SettingsSection
        className="authPosterSettings"
        description="로그인 화면 배경에 사용할 포스터를 선택합니다."
        headingActions={(
          managing ? (
            <div className="authPosterManageActions">
              <ActionButton disabled={saveMutation.isPending} onClick={cancelManaging} size="compact">취소</ActionButton>
              <ActionButton
                className="authPosterManageToggle"
                disabled={!changed || saveMutation.isPending}
                loading={saveMutation.isPending}
                loadingLabel="저장 중"
                onClick={() => saveMutation.mutate(posters)}
                size="compact"
                variant="primary"
              >
                변경 저장
              </ActionButton>
            </div>
          ) : (
            <ActionButton
              className="authPosterManageToggle"
              disabled={selectedQuery.isLoading || !!selectedQuery.error}
              onClick={startManaging}
              size="compact"
            >
              관리
            </ActionButton>
          )
        )}
        title="로그인 배경"
      >
        {selectedQuery.isLoading && <AuthPostersSkeleton count={12} />}
        {selectedQuery.error && <Notice state="error">{selectedQuery.error.message}</Notice>}
        {selectedQuery.data && (
          <div>
            <div
              aria-hidden={!managing}
              className={`settingsReveal${managing ? " isExpanded" : ""}`}
              {...(!managing ? { inert: "" } : {})}
            >
              <div className="settingsRevealContent">
                <div className="authPosterManageBar">
                  <div className="authPosterSelectionSummary">
                    <strong>{posters.length} / {MAX_AUTH_POSTERS}</strong>
                  </div>
                  <div className="authPosterManageActions">
                    <ActionButton variant="danger" disabled={!posters.length || saveMutation.isPending} onClick={clearPosters} size="compact">
                      전체 선택 해제
                    </ActionButton>
                    <ActionButton disabled={saveMutation.isPending} onClick={openAddDialog} size="compact">포스터 선택</ActionButton>
                  </div>
                </div>
              </div>
            </div>
            {posters.length
              ? <SelectedPosterGrid managing={managing} onRemove={removePoster} pending={saveMutation.isPending} posters={posters} />
              : <p className="authPosterEmpty">선택된 포스터가 없어 기본 배경을 사용합니다.</p>}
          </div>
        )}
        {selectedQuery.data && saveMutation.error && <Notice state="error">{saveMutation.error.message}</Notice>}
      </SettingsSection>

      {addDialogOpen && (
        <AddPosterDialog
          onApply={applyPosters}
          onClose={() => setAddDialogOpen(false)}
          selected={posters}
        />
      )}
    </>
  );
}
