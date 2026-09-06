import { faCheck, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../../components/ui/FontAwesomeIcon";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listAuthPosters, listRankedAuthPosters, searchAuthPosters, updateAuthPosters } from "../../../api";
import { AUTH_POSTER_RANKING_CACHE_TTL_MS } from "../../../lib/cache";
import { DialogFrame } from "../../../components/dialog/DialogFrame";
import type { AuthPoster } from "../../../types";
import { ActionButton, AuthPosterPickerSkeleton, AuthPostersSkeleton, Notice, SegmentedControl, SettingsSection } from "../../../components/ui";

const MAX_AUTH_POSTERS = 30;
const EMPTY_AUTH_POSTERS: AuthPoster[] = [];

type PosterSource = "search" | "popular";

function posterKey(poster: Pick<AuthPoster, "media_type" | "tmdb_id">) {
  return `${poster.media_type}:${poster.tmdb_id}`;
}

function posterLabel(poster: AuthPoster) {
  return `${poster.title} · ${poster.media_type === "movie" ? "영화" : "TV"}${poster.year ? ` · ${poster.year}` : ""}`;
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

function PosterPreview({ poster }: { poster: AuthPoster }) {
  return (
    <article className="authPosterPreview">
      <span className="authPosterArtwork">
        <img alt="" decoding="async" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
      </span>
      <span className="authPosterPreviewCopy">
        <strong title={poster.title}>{poster.title}</strong>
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
  existing,
  onToggle,
  picked,
  posters,
  slots
}: {
  existing: AuthPoster[];
  onToggle: (poster: AuthPoster) => void;
  picked: AuthPoster[];
  posters: AuthPoster[];
  slots: number;
}) {
  const existingKeys = useMemo(() => new Set(existing.map(posterKey)), [existing]);
  const pickedKeys = useMemo(() => new Set(picked.map(posterKey)), [picked]);
  const full = picked.length >= slots;

  return (
    <div className="authPosterPickerGrid">
      {posters.map((poster) => {
        const key = posterKey(poster);
        const alreadySelected = existingKeys.has(key);
        const active = pickedKeys.has(key);
        const disabled = alreadySelected || (!active && full);
        const actionLabel = alreadySelected ? "이미 선택됨" : active ? "선택 해제" : "추가 선택";
        return (
          <button
            aria-label={`${posterLabel(poster)} · ${actionLabel}`}
            aria-pressed={active}
            className={`authPosterPickerChoice${active || alreadySelected ? " isSelected" : ""}`}
            disabled={disabled}
            key={key}
            onClick={() => onToggle(poster)}
            title={actionLabel}
            type="button"
          >
            <PosterPreview poster={poster} />
            {(active || alreadySelected) && <span className="authPosterSelectionMark"><FontAwesomeIcon icon={faCheck} /></span>}
          </button>
        );
      })}
    </div>
  );
}

function AddPosterDialog({
  error,
  onAdd,
  onApply,
  onClose,
  saving,
  selected
}: {
  error?: Error | null;
  onAdd: (posters: AuthPoster[]) => Promise<void>;
  onApply: (posters: AuthPoster[]) => Promise<void>;
  onClose: () => void;
  saving: boolean;
  selected: AuthPoster[];
}) {
  const [source, setSource] = useState<PosterSource>("search");
  const [query, setQuery] = useState("");
  const [searchMediaType, setSearchMediaType] = useState<"movie" | "tv" | "">("");
  const [picked, setPicked] = useState<AuthPoster[]>([]);
  const [popularSelection, setPopularSelection] = useState<AuthPoster[]>(selected);
  const slots = Math.max(0, MAX_AUTH_POSTERS - selected.length);
  const searchMutation = useMutation({ mutationFn: () => searchAuthPosters(query.trim(), searchMediaType) });
  const rankingQuery = useQuery({
    queryKey: ["auth-posters", "ranking", "mixed"],
    queryFn: listRankedAuthPosters,
    enabled: source === "popular",
    retry: false,
    staleTime: AUTH_POSTER_RANKING_CACHE_TTL_MS,
    gcTime: AUTH_POSTER_RANKING_CACHE_TTL_MS
  });
  const ranked = rankingQuery.data ?? [];
  const allPopularPosters = useMemo(() => mergePosters(popularSelection, ranked), [popularSelection, ranked]);
  const popularSelectionChanged = !samePosterList(popularSelection, selected);
  const allPopularSelectionChanged = !samePosterList(allPopularPosters, selected);

  const changeSource = (nextSource: PosterSource) => {
    setSource(nextSource);
    setPicked([]);
    setPopularSelection(selected);
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setPicked([]);
    searchMutation.mutate();
  };
  const toggleSearchPoster = (poster: AuthPoster) => {
    setPicked((current) => {
      const key = posterKey(poster);
      return current.some((item) => posterKey(item) === key)
        ? current.filter((item) => posterKey(item) !== key)
        : current.length < slots ? [...current, poster] : current;
    });
  };
  const togglePopularPoster = (poster: AuthPoster) => {
    setPopularSelection((current) => {
      const key = posterKey(poster);
      return current.some((item) => posterKey(item) === key)
        ? current.filter((item) => posterKey(item) !== key)
        : current.length < MAX_AUTH_POSTERS ? [...current, poster] : current;
    });
  };
  const saveAndClose = async (posters: AuthPoster[], save: (next: AuthPoster[]) => Promise<void>) => {
    try {
      await save(posters);
      onClose();
    } catch {
      // The mutation error is rendered below and the dialog remains open.
    }
  };

  return (
    <DialogFrame className="authPosterPickerDialog" onClose={onClose} title="포스터 추가">
      <SegmentedControl
        ariaLabel="포스터 추가 방식"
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
                <PosterPickerGrid existing={selected} onToggle={toggleSearchPoster} picked={picked} posters={searchMutation.data} slots={slots} />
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
            {!!ranked.length && (
              <PosterPickerScroll itemCount={ranked.length} label="인기 포스터 목록">
                <PosterPickerGrid existing={EMPTY_AUTH_POSTERS} onToggle={togglePopularPoster} picked={popularSelection} posters={ranked} slots={MAX_AUTH_POSTERS} />
              </PosterPickerScroll>
            )}
          </>
        )}
      </div>

      {error && <Notice state="error">{error.message}</Notice>}
      <div className={`authPosterDialogActions${source === "popular" ? " authPosterPopularActions" : ""}`}>
        <span>{source === "popular" ? popularSelection.length : selected.length + picked.length} / {MAX_AUTH_POSTERS}</span>
        <div>
          <ActionButton data-dialog-close disabled={saving}>취소</ActionButton>
          {source === "popular" && (
            <ActionButton disabled={!allPopularSelectionChanged} loading={saving} onClick={() => saveAndClose(allPopularPosters, onApply)}>
              {saving ? "추가하는 중" : "전체 추가"}
            </ActionButton>
          )}
          <ActionButton variant="primary"

            disabled={source === "popular" ? !popularSelectionChanged : !picked.length}
            loading={saving}
            onClick={() => source === "popular" ? saveAndClose(popularSelection, onApply) : saveAndClose(picked, onAdd)}
          >
            {saving ? "저장하는 중" : source === "popular" ? "선택 항목 적용" : picked.length ? `선택한 ${picked.length}개 추가` : "선택 항목 추가"}
          </ActionButton>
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
      {posters.map((poster) => managing ? (
        <button
          aria-label={`${posterLabel(poster)} · 제거`}
          className="authPosterSelectedItem"
          disabled={pending}
          key={posterKey(poster)}
          onClick={() => onRemove(poster)}
          title={`${poster.title} 제거`}
          type="button"
        >
          <img alt="" onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
          <span aria-hidden="true"><FontAwesomeIcon icon={faXmark} /></span>
        </button>
      ) : (
        <span className="authPosterSelectedItem" key={posterKey(poster)} title={poster.title}>
          <img alt={poster.title} onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
        </span>
      ))}
    </div>
  );
}

export default function AuthPosterSettings() {
  const queryClient = useQueryClient();
  const selectedQuery = useQuery({ queryKey: ["auth-posters", "admin"], queryFn: listAuthPosters });
  const [managing, setManaging] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const saveMutation = useMutation({
    mutationFn: updateAuthPosters,
    onSuccess: async (updated) => {
      queryClient.setQueryData(["auth-posters", "admin"], updated);
      await queryClient.invalidateQueries({ queryKey: ["auth-posters", "public"] });
    }
  });
  const posters = selectedQuery.data ?? [];

  const openAddDialog = () => {
    saveMutation.reset();
    setAddDialogOpen(true);
  };
  const addPosters = async (additions: AuthPoster[]) => {
    await saveMutation.mutateAsync(mergePosters(posters, additions));
  };
  const applyPosters = async (nextPosters: AuthPoster[]) => {
    await saveMutation.mutateAsync(nextPosters);
  };
  const removePoster = (poster: AuthPoster) => {
    saveMutation.reset();
    saveMutation.mutate(posters.filter((item) => posterKey(item) !== posterKey(poster)));
  };
  const clearPosters = () => {
    saveMutation.reset();
    saveMutation.mutate([]);
  };

  return (
    <>
      <SettingsSection
        className="authPosterSettings"
        description="로그인 화면 배경에 사용할 포스터를 선택합니다."
        headingActions={(
          <ActionButton
            className="authPosterManageToggle"
            disabled={selectedQuery.isLoading || !!selectedQuery.error || saveMutation.isPending}
            onClick={() => setManaging((current) => !current)}
            size="compact"
          >
            {managing ? "완료" : "관리"}
          </ActionButton>
        )}
        title="로그인 배경"
      >
        {selectedQuery.isLoading && <AuthPostersSkeleton count={12} />}
        {selectedQuery.error && <Notice state="error">{selectedQuery.error.message}</Notice>}
        {selectedQuery.data && (
          <>
            {managing && (
              <div className="authPosterManageBar">
                <div className="authPosterSelectionSummary">
                  <strong>{posters.length} / {MAX_AUTH_POSTERS}</strong>
                </div>
                <div className="authPosterManageActions">
                  <ActionButton variant="danger" disabled={!posters.length} loading={saveMutation.isPending} onClick={clearPosters} size="compact">
                    {saveMutation.isPending ? "저장 중" : "전체 삭제"}
                  </ActionButton>
                  <ActionButton disabled={saveMutation.isPending} onClick={openAddDialog} size="compact">포스터 추가</ActionButton>
                </div>
              </div>
            )}
            {posters.length
              ? <SelectedPosterGrid managing={managing} onRemove={removePoster} pending={saveMutation.isPending} posters={posters} />
              : <p className="authPosterEmpty">선택된 포스터가 없어 기본 배경을 사용합니다.</p>}
            {saveMutation.error && !addDialogOpen && <Notice state="error">{saveMutation.error.message}</Notice>}
          </>
        )}
      </SettingsSection>

      {addDialogOpen && (
        <AddPosterDialog
          error={saveMutation.error}
          onAdd={addPosters}
          onApply={applyPosters}
          onClose={() => setAddDialogOpen(false)}
          saving={saveMutation.isPending}
          selected={posters}
        />
      )}
    </>
  );
}
