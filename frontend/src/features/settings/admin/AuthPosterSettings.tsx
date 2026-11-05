import { useT, type Translate } from "../../../i18n";
import { AuthPosterPickerSkeleton, AuthPostersSkeleton } from "../SettingsSkeleton";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../../components/ui/FontAwesomeIcon";
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listAuthPosters, listRankedAuthPosters, searchAuthPosters, updateAuthPosters } from "../../../api/admin";
import { AUTH_POSTER_RANKING_CACHE_TTL_MS } from "../../../lib/cache";
import { useLeavingItems } from "../../../lib/leavingItems";
import { queryKeys } from "../../../lib/queryKeys";
import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { DialogPresence } from "../../../components/dialog/DialogPresence";
import { useToast } from "../../../components/feedback/Toast";
import { FadeScroll } from "../../../components/scroll/FadeScroll";
import { useDragScroll } from "../../../components/scroll/useDragScroll";
import scrollStyles from "../../../components/scroll/scroll.module.css";
import type { AuthPoster } from "../../../types/auth";
import { ActionButton, Notice, Reveal, Select, SettingsSection, TextInput, Tooltip } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import { PosterButton } from "../../../components/poster/PosterCards";
import { PosterCardSlot, PosterGridFrame, PosterMetaRow, PosterSummary } from "../../../components/poster/PosterLayout";
import settingsStyles from "../settings.module.css";

const MAX_AUTH_POSTERS = 30;

function posterKey(poster: Pick<AuthPoster, "media_type" | "tmdb_id">) {
  return `${poster.media_type}:${poster.tmdb_id}`;
}

function posterMeta(t: Translate, poster: AuthPoster) {
  return `${poster.media_type === "movie" ? t("media.categories.movie") : "TV"}${poster.year ? ` · ${poster.year}` : ""}`;
}

function posterLabel(t: Translate, poster: AuthPoster) {
  return `${poster.title} (${posterMeta(t, poster)})`;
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
  const t = useT();
  const selectedKeys = useMemo(() => new Set(selected.map(posterKey)), [selected]);
  const full = selected.length >= MAX_AUTH_POSTERS;

  return (
    <PosterGridFrame className={settingsStyles.authPosterPickerGrid} compact>
      {posters.map((poster) => {
        const key = posterKey(poster);
        const active = selectedKeys.has(key);
        const disabled = !active && full;
        return (
          <PosterCardSlot className={settingsStyles.authPosterPickerSlot} key={key}>
            <PosterButton
              disabled={disabled}
              label={t("settings.authPosters.selectionLabel", { poster: posterLabel(t, poster), action: active ? t("settings.authPosters.deselect") : t("settings.authPosters.select") })}
              onOpen={() => onToggle(poster)}
              placeholder={poster.media_type === "movie" ? t("media.categories.movie") : "TV"}
              posterUrl={poster.image_url}
              pressed={active}
              selected={active}
              title={poster.title}
            />
            <PosterMetaRow><PosterSummary textOnly tooltip={posterMeta(t, poster)}>{posterMeta(t, poster)}</PosterSummary></PosterMetaRow>
          </PosterCardSlot>
        );
      })}
    </PosterGridFrame>
  );
}

export function AuthPosterSelectionPile({ posters, onRemove }: {
  posters: AuthPoster[];
  onRemove: (poster: AuthPoster) => void;
}) {
  const t = useT();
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
    <div className={cx(scrollStyles.frame, settingsStyles.authPosterPileFrame, edges.left && scrollStyles.canScrollLeft, edges.right && scrollStyles.canScrollRight)}>
      <ul
        {...dragProps}
        aria-label={t("settings.authPosters.selectedPosters")}
        className={cx(settingsStyles.authPosterSelectionPile, dragging ? settingsStyles.isDragging : "")}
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
              <Tooltip content={posterLabel(t, poster)} disabled={leaving || dragging}>
                {(trigger) => (
                  <button
                    {...trigger}
                    aria-label={t("settings.authPosters.deselectLabel", { poster: posterLabel(t, poster) })}
                    className={settingsStyles.authPosterSelectionButton}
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
  const t = useT();
  const [query, setQuery] = useState("");
  const [searchMediaType, setSearchMediaType] = useState<"movie" | "tv" | "">("");
  const [selection, setSelection] = useState<AuthPoster[]>(selected);
  const searchMutation = useMutation({ mutationFn: () => searchAuthPosters(query.trim(), searchMediaType) });
  // The popular ranking sits under the search box until a search takes its place.
  const searching = !searchMutation.isIdle;
  const rankingQuery = useQuery({
    queryKey: queryKeys.authPosters.ranking("mixed"),
    queryFn: listRankedAuthPosters,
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

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    searchMutation.mutate();
  };
  const changeQuery = (nextQuery: string) => {
    setQuery(nextQuery);
    if (!nextQuery.trim()) searchMutation.reset();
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
    <DialogFrame className={settingsStyles.authPosterPickerDialog} onClose={onClose} title={t("settings.authPosters.pickerTitle")}>
      <div className={settingsStyles.authPosterDialogBody}>
        <form aria-busy={searchMutation.isPending} className={settingsStyles.authPosterSearchForm} onSubmit={submitSearch}>
          <TextInput
            aria-label={t("settings.authPosters.workTitle")}
            enterKeyHint="search"
            inputMode="search"
            maxLength={200}
            onChange={(event) => changeQuery(event.target.value)}
            placeholder={t("settings.authPosters.searchPlaceholder")}
            type="search"
            value={query}
          />
          <Select
            aria-label={t("settings.authPosters.category")}
            className={settingsStyles.authPosterSearchScope}
            onChange={(event) => setSearchMediaType(event.target.value as "movie" | "tv" | "")}
            value={searchMediaType}
          >
            <option value="">{t("settings.authPosters.all")}</option>
            <option value="movie">{t("media.categories.movie")}</option>
            <option value="tv">TV</option>
          </Select>
        </form>

        {searching ? (
          <>
            {searchMutation.isPending && (
              <PosterPickerScroll itemCount={12} label={t("settings.authPosters.searching")}>
                <AuthPosterPickerSkeleton />
              </PosterPickerScroll>
            )}
            {searchMutation.error && <Notice state="error">{searchMutation.error.message}</Notice>}
            {searchMutation.data && !searchMutation.data.length && <p className={settingsStyles.authPosterEmpty}>{t("settings.authPosters.empty")}</p>}
            {!!searchMutation.data?.length && (
              <PosterPickerScroll itemCount={searchMutation.data.length} label={t("settings.authPosters.searchResults")}>
                <div className={settingsStyles.authPosterResultHeading}>
                  <strong>{t("settings.authPosters.results")}</strong>
                  <span>{t("settings.authPosters.count", { count: searchMutation.data.length })}</span>
                </div>
                <PosterPickerGrid onToggle={togglePoster} posters={searchMutation.data} selected={selection} />
              </PosterPickerScroll>
            )}
          </>
        ) : (
          <>
            {rankingQuery.isLoading && (
              <PosterPickerScroll itemCount={12} label={t("settings.authPosters.loadingPopular")}>
                <AuthPosterPickerSkeleton />
              </PosterPickerScroll>
            )}
            {rankingQuery.error && (
              <div className={settingsStyles.authPosterLoadError}>
                <Notice state="error">{rankingQuery.error.message}</Notice>
                <ActionButton onClick={() => rankingQuery.refetch()} size="compact">{t("settings.authPosters.retry")}</ActionButton>
              </div>
            )}
            {!!ranked?.length && (
              <PosterPickerScroll itemCount={ranked.length} label={t("settings.authPosters.popularPosters")}>
                <div className={settingsStyles.authPosterResultHeading}>
                  <strong>{t("settings.authPosters.popularRank")}</strong>
                  <span>{t("settings.authPosters.count", { count: ranked.length })}</span>
                </div>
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
            {!searching && !!ranked?.length && (
              <ActionButton disabled={!allPopularSelectionChanged} onClick={() => applyAndClose(allPopularPosters)} size="compact">{t("settings.authPosters.selectAll")}</ActionButton>
            )}
            <ActionButton
              disabled={!selectionChanged}
              onClick={() => applyAndClose(selection)}
              variant="primary"
            >
              {t("settings.authPosters.done")}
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
  const t = useT();
  return (
    <div className={cx(settingsStyles.authPosterSelectedGrid, managing ? settingsStyles.isManaging : "")}>
      {posters.map((poster) => (
        <span className={settingsStyles.authPosterSelectedItem} key={posterKey(poster)} title={poster.title}>
          <img alt={managing ? "" : poster.title} onError={(event) => { event.currentTarget.hidden = true; }} src={poster.image_url} />
          <button
            aria-hidden={!managing}
            aria-label={t("settings.authPosters.removeLabel", { poster: posterLabel(t, poster) })}
            className={settingsStyles.authPosterRemove}
            disabled={!managing || pending}
            onClick={() => onRemove(poster)}
            title={t("settings.authPosters.removeTitle", { title: poster.title })}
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
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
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
      showToast(t("settings.authPosters.saved"));
      await queryClient.invalidateQueries({ queryKey: queryKeys.authPosters.public });
    },
    onError: (error) => showToast(error.message, "error")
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
        description={t("settings.authPosters.description")}
        headingActions={(
          managing ? (
            <div className={cx(settingsStyles.authPosterManageActions, settingsStyles.authPosterHeadingReveal)}>
              <ActionButton disabled={saveMutation.isPending} onClick={cancelManaging} size="compact">{t("common.dialogConfirm.cancel")}</ActionButton>
              <ActionButton
                className={settingsStyles.authPosterManageToggle}
                disabled={!changed || saveMutation.isPending}
                loading={saveMutation.isPending}
                loadingLabel={t("common.artworkCropStage.saving")}
                onClick={() => saveMutation.mutate(posters)}
                size="compact"
                variant="primary"
              >
                {t("settings.authPosters.save")}
              </ActionButton>
            </div>
          ) : (
            <ActionButton
              className={cx(settingsStyles.authPosterManageToggle, settingsStyles.authPosterHeadingReveal)}
              disabled={selectedQuery.isLoading || !!selectedQuery.error}
              onClick={startManaging}
              size="compact"
            >
              {t("settings.authPosters.manage")}
            </ActionButton>
          )
        )}
        title={t("settings.authPosters.title")}
      >
        {selectedQuery.isLoading && <AuthPostersSkeleton />}
        {selectedQuery.error && <Notice state="error">{selectedQuery.error.message}</Notice>}
        {selectedQuery.data && (
          <div>
            <Reveal open={managing}>
              <div className={settingsStyles.authPosterManageBar}>
                <div className={settingsStyles.authPosterSelectionSummary}>
                  <strong>{posters.length} / {MAX_AUTH_POSTERS}</strong>
                </div>
                <div className={settingsStyles.authPosterManageActions}>
                  <ActionButton variant="danger" disabled={!posters.length || saveMutation.isPending} onClick={clearPosters} size="compact">
                    {t("settings.authPosters.deselectAll")}
                  </ActionButton>
                  <ActionButton disabled={saveMutation.isPending} onClick={openAddDialog} size="compact">{t("settings.authPosters.selectPosters")}</ActionButton>
                </div>
              </div>
            </Reveal>
            {posters.length
              ? <SelectedPosterGrid managing={managing} onRemove={removePoster} pending={saveMutation.isPending} posters={posters} />
              : <p className={settingsStyles.authPosterEmpty}>{t("settings.authPosters.defaultBackground")}</p>}
          </div>
        )}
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
