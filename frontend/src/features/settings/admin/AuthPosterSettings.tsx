import { AuthPosterPickerSkeleton, AuthPostersSkeleton } from "../SettingsSkeleton";
import { faCheck, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../../components/ui/FontAwesomeIcon";
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listAuthPosters, listRankedAuthPosters, searchAuthPosters, updateAuthPosters } from "../../../api/admin";
import { AUTH_POSTER_RANKING_CACHE_TTL_MS } from "../../../lib/cache";
import { useLeavingItems } from "../../../lib/leavingItems";
import { queryKeys } from "../../../lib/queryKeys";
import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { DialogPresence } from "../../../components/dialog/DialogPresence";
import { FadeScroll } from "../../../components/scroll/FadeScroll";
import { useDragScroll } from "../../../components/scroll/useDragScroll";
import type { AuthPoster } from "../../../types/auth";
import { ActionButton, Notice, OverflowText, SegmentedControl, SettingsSection, Tooltip } from "../../../components/ui";
import settingsStyles from "../settings.module.css";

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
    <article className={settingsStyles.authPosterPreview}>
      <span className={settingsStyles.authPosterArtwork}>
        <img alt="" decoding="async" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
        {selected && <span aria-hidden="true" className={settingsStyles.authPosterSelectionMark}><FontAwesomeIcon icon={faCheck} /></span>}
      </span>
      <span className={settingsStyles.authPosterPreviewCopy}>
        <OverflowText as="strong" tooltip={poster.title}>{poster.title}</OverflowText>
        <span>{poster.media_type === "movie" ? "영화" : "TV"}{poster.year ? ` · ${poster.year}` : ""}</span>
      </span>
    </article>
  );
}

function PosterPickerScroll({ children, itemCount, label }: { children: ReactNode; itemCount: number; label: string }) {
  return <FadeScroll className={settingsStyles.authPosterPickerResults} contentKey={itemCount} frameClassName={settingsStyles.authPosterPickerFrame} label={label}>{children}</FadeScroll>;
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
    <div className={settingsStyles.authPosterPickerGrid}>
      {posters.map((poster) => {
        const key = posterKey(poster);
        const active = selectedKeys.has(key);
        const disabled = !active && full;
        const actionLabel = active ? "선택 해제" : "선택";
        return (
          <button
            aria-label={`${posterLabel(poster)} · ${actionLabel}`}
            aria-pressed={active}
            className={settingsStyles.authPosterPickerChoice}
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
  // Departing cards keep their slot while they fade out.
  const [rendered, finishLeaving] = useLeavingItems(posters, posterKey);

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
  }, [posters.length, rendered.length]);

  return (
    <div className={[settingsStyles.authPosterPileFrame, edges.left ? settingsStyles.hasLeft : "", edges.right ? settingsStyles.hasRight : ""].filter(Boolean).join(" ")}>
      <ul
        {...dragProps}
        aria-label="담은 포스터"
        className={[settingsStyles.authPosterSelectionPile, dragging ? settingsStyles.isDragging : ""].filter(Boolean).join(" ")}
        ref={pileRef}
        tabIndex={-1}
        style={{ "--poster-count": posters.length } as CSSProperties}
        onScroll={updateEdges}
        onTransitionEnd={updateEdges}
      >
        {rendered.map(({ item: poster, index: slot, leaving }) => {
          const key = posterKey(poster);
          return (
            <li
              aria-hidden={leaving || undefined}
              className={leaving ? settingsStyles.isLeaving : undefined}
              key={key}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget && leaving) finishLeaving(key);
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
    <DialogFrame className={settingsStyles.authPosterPickerDialog} onClose={onClose} title="포스터 선택">
      <SegmentedControl
        ariaLabel="포스터 선택 방식"
        className={settingsStyles.authPosterSourceSwitch}
        onChange={changeSource}
        options={[
          { label: "검색", value: "search" },
          { label: "인기 순위", value: "popular" }
        ]}
        value={source}
      />

      <div className={settingsStyles.authPosterDialogBody}>
        {source === "search" && (
          <>
            <form aria-busy={searchMutation.isPending} className={settingsStyles.authPosterSearchForm} onSubmit={submitSearch}>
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
                className={["formControl", settingsStyles.authPosterSearchScope].filter(Boolean).join(" ")}
                onChange={(event) => setSearchMediaType(event.target.value as "movie" | "tv" | "")}
                value={searchMediaType}
              >
                <option value="">전체</option>
                <option value="movie">영화</option>
                <option value="tv">TV</option>
              </select>
            </form>

            {searchMutation.error && <Notice state="error">{searchMutation.error.message}</Notice>}
            {searchMutation.data && !searchMutation.data.length && <p className={settingsStyles.authPosterEmpty}>포스터가 있는 검색 결과가 없습니다.</p>}
            {!!searchMutation.data?.length && (
              <PosterPickerScroll itemCount={searchMutation.data.length} label="포스터 검색 결과">
                <div className={settingsStyles.authPosterResultHeading}>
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
              <div className={settingsStyles.authPosterLoadError}>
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

      <div className={settingsStyles.authPosterDialogActions}>
        <AuthPosterSelectionPile posters={selection} onRemove={togglePoster} />
        <div className={settingsStyles.authPosterCommitRow}>
          <span className={settingsStyles.authPosterSelectionCount}>{selection.length} / {MAX_AUTH_POSTERS}</span>
          <div className={settingsStyles.authPosterCommitButtons}>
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
    <div className={[settingsStyles.authPosterSelectedGrid, managing ? settingsStyles.isManaging : ""].filter(Boolean).join(" ")}>
      {posters.map((poster) => (
        <span className={settingsStyles.authPosterSelectedItem} key={posterKey(poster)} title={poster.title}>
          <img alt={managing ? "" : poster.title} onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
          <button
            aria-hidden={!managing}
            aria-label={`${posterLabel(poster)} · 제거`}
            className={settingsStyles.authPosterRemove}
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
        className={settingsStyles.authPosterSettings}
        description="로그인 화면 배경에 사용할 포스터를 선택합니다."
        headingActions={(
          managing ? (
            <div className={settingsStyles.authPosterManageActions}>
              <ActionButton disabled={saveMutation.isPending} onClick={cancelManaging} size="compact">취소</ActionButton>
              <ActionButton
                className={settingsStyles.authPosterManageToggle}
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
              className={settingsStyles.authPosterManageToggle}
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
              className={[settingsStyles.reveal, managing ? settingsStyles.isExpanded : ""].filter(Boolean).join(" ")}
              {...(!managing ? { inert: "" } : {})}
            >
              <div className={settingsStyles.revealContent}>
                <div className={settingsStyles.authPosterManageBar}>
                  <div className={settingsStyles.authPosterSelectionSummary}>
                    <strong>{posters.length} / {MAX_AUTH_POSTERS}</strong>
                  </div>
                  <div className={settingsStyles.authPosterManageActions}>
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
              : <p className={settingsStyles.authPosterEmpty}>선택된 포스터가 없어 기본 배경을 사용합니다.</p>}
          </div>
        )}
        {selectedQuery.data && saveMutation.error && <Notice state="error">{saveMutation.error.message}</Notice>}
      </SettingsSection>

      <DialogPresence>{addDialogOpen && (
        <AddPosterDialog
          onApply={applyPosters}
          onClose={() => setAddDialogOpen(false)}
          selected={posters}
        />
      )}</DialogPresence>
    </>
  );
}
