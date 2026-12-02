import { useT } from "../../i18n";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faSliders } from "@fortawesome/free-solid-svg-icons";
import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { deleteHomeBackground, updatePreferences, uploadHomeBackground } from "../../api/auth";
import { getLibraryHome } from "../../api/library";
import { useLibraryCounts } from "../../lib/libraryCounts";
import { preferencesMutationScope } from "../../lib/preferences";
import { putChanged } from "../../lib/mutationQueue";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import { queryKeys } from "../../lib/queryKeys";
import { defaultPreferences, getHomeSectionLabel } from "../../lib/mediaDefinitions";
import { PosterShelf } from "../../components/poster/PosterCards";
import { PosterShelfSkeleton } from "../../components/poster/PosterSkeleton";
import { LibraryEmptyState } from "../library/LibraryEmptyState";
import type { HomeSectionKey, UserPreferences } from "../../types/preferences";
import type { LibraryRecord } from "../../types/library";
import type { ListItemOpeners } from "../lists/openListItem";
import type { HomeLayoutUpdate } from "./HomeLayoutDialog";
import { HomeListSection } from "./HomeListSection";
import { homeSectionId, isListSection, sameHomeSections } from "./homeSections";
import { LoadError, LoadingState, PageHeading, PageHeadingAction, PageScreen } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useOverArtwork } from "../../components/artwork/overArtwork";
import { cx } from "../../lib/cx";
import libraryStyles from "../library/library.module.css";
import homeStyles from "./home.module.css";

const HomeLayoutDialog = lazy(() => import("./HomeLayoutDialog"));

// How far down the workspace the home background stays dark enough for white words (`HomeBackground` shades its top
// 360px and fades the picture out below): a section starting above this line is over the picture.
const BACKGROUND_TEXT_LINE = 300;

/**
 * The sections over the background's dark top, those starting above `BACKGROUND_TEXT_LINE` in the workspace, by where
 * they are rather than by their order: an empty first section is short, and the one after it rises over the picture
 * too. Measured after each draw of the page, as sections are reordered, and whenever its size changes, as a section
 * fills or empties. Each section takes its element from `sectionRef(id)`.
 */
function useSectionsOverBackground() {
  const screenRef = useRef<HTMLElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const refs = useRef(new Map<string, (element: HTMLElement | null) => void>());
  const [over, setOver] = useState<ReadonlySet<string>>(() => new Set());

  const measure = useCallback(() => {
    const workspace = screenRef.current?.closest("main");
    if (!workspace) return;
    const top = workspace.getBoundingClientRect().top;
    const next = new Set<string>();
    elements.current.forEach((element, id) => {
      if (element.getBoundingClientRect().top - top < BACKGROUND_TEXT_LINE) next.add(id);
    });
    setOver((current) => (current.size === next.size && [...next].every((id) => current.has(id)) ? current : next));
  }, []);

  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const screen = screenRef.current;
    if (!screen) return;
    const observer = new ResizeObserver(measure);
    observer.observe(screen);
    return () => observer.disconnect();
  }, [measure]);

  const sectionRef = useCallback((id: string) => {
    let ref = refs.current.get(id);
    if (!ref) {
      ref = (element) => {
        if (element) elements.current.set(id, element);
        else elements.current.delete(id);
      };
      refs.current.set(id, ref);
    }
    return ref;
  }, []);

  return { over, screenRef, sectionRef };
}

export function HomeScreen({
  onOpenCatalog,
  onOpenDiscover,
  onOpenDetail,
  onOpenWork,
  preferences
}: ListItemOpeners & {
  onOpenDiscover: () => void;
  onOpenDetail: (entryId: number, entry: LibraryRecord) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { over, screenRef, sectionRef } = useSectionsOverBackground();
  const overArtwork = useOverArtwork();
  const sectionClassName = (id: string) => (overArtwork && over.has(id) ? homeStyles.overBackground : undefined);
  const [customizing, setCustomizing] = useState(false);
  const sections = preferences.home_sections ?? defaultPreferences.home_sections;
  // The built-in sections' first cards, which the server picks and orders for the layout drawn here; a list section
  // reads its list. Another layout keeps the cards shown until its own come, and a section just added waits.
  const builtinSections = useMemo(
    () => sections.filter((section) => !isListSection(section)).map(({ key, limit }) => ({ key, limit })),
    [sections]
  );
  const homeQuery = useQuery({
    queryKey: queryKeys.library.home(builtinSections),
    queryFn: ({ signal }) => getLibraryHome(builtinSections, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    // A home of lists alone has no built-in section to ask for.
    enabled: builtinSections.length > 0
  });
  const counts = useLibraryCounts().data;
  // Empty only once the counts say so, and, with built-in sections, once this layout's own home read finds no card
  // either: counts read a moment earlier can still be zero after a first work was added on another device.
  const homeReadEmpty = builtinSections.length === 0
    || (!!homeQuery.data && !homeQuery.isPlaceholderData && !homeQuery.data.some((section) => section.items.length));
  const libraryEmpty = !!counts && Object.values(counts).every((count) => !count.cards) && homeReadEmpty;
  const sectionOrderRef = useRef(new Map<HomeSectionKey, number[]>());
  const sectionItems = useMemo(() => {
    const result = new Map<HomeSectionKey, LibraryRecord[]>();

    // Built-in sections keep each card in place as records change; a list section shows the list's own order.
    homeQuery.data?.forEach((section) => {
      const sortedItems = section.items;
      const itemById = new Map(sortedItems.map((item) => [item.id, item]));
      const stableIds = (sectionOrderRef.current.get(section.key) ?? []).filter((id) => itemById.has(id));
      const seenIds = new Set(stableIds);

      sortedItems.forEach((item) => {
        if (!seenIds.has(item.id)) {
          stableIds.push(item.id);
          seenIds.add(item.id);
        }
      });

      sectionOrderRef.current.set(section.key, stableIds);
      result.set(section.key, stableIds.map((id) => itemById.get(id)).filter((item): item is LibraryRecord => Boolean(item)));
    });

    return result;
  }, [homeQuery.data]);
  const preferencesMutation = useMutation({
    scope: preferencesMutationScope,
    // The background goes as a file of its own before the sections, which go only when changed; each answers with the
    // preferences as saved.
    mutationFn: ({ background, sections: next }: HomeLayoutUpdate) => {
      const steps: SaveStep<UserPreferences | null, "background" | "sections">[] = [];
      if (background.kind === "replace") steps.push({ key: "background", run: () => uploadHomeBackground(background.file) });
      if (background.kind === "remove") steps.push({ key: "background", run: () => deleteHomeBackground() });
      if (!sameHomeSections(next, sections)) steps.push({ key: "sections", run: () => updatePreferences({ home_sections: next }) });
      return runOrderedSave<UserPreferences | null, "background" | "sections">(null, steps);
    },
    onSuccess: async ({ value: updated }) => {
      if (updated) await putChanged(queryClient, queryKeys.preferences, () => updated);
      setCustomizing(false);
    },
    // A background saved before the sections failed shows at once. The sections may have been stored all the same, with
    // only their answer lost, so the preferences are read again either way.
    onError: async (error) => {
      if (error instanceof PartialSaveError && error.savedValue) await putChanged(queryClient, queryKeys.preferences, () => error.savedValue as UserPreferences);
      await queryClient.invalidateQueries({ queryKey: queryKeys.preferences });
    }
  });
  const layoutError = preferencesMutation.error;

  return (
    <PageScreen className={cx(libraryStyles.emptyStateScreen, homeStyles.screen, overArtwork && homeStyles.overArtwork)} ref={screenRef}>
      <PageHeading
        actions={<PageHeadingAction label={t("home.screen.edit")} onClick={() => { preferencesMutation.reset(); setCustomizing(true); }} title={t("home.screen.edit")}><FontAwesomeIcon icon={faSliders} /></PageHeadingAction>}
        title={t("app.nav.home")}
      />
      {libraryEmpty && <LibraryEmptyState onOpenDiscover={onOpenDiscover} />}
      {/* Also over the cards of an earlier read, which leave a section just added without its own. */}
      {homeQuery.isError && <LoadError message={homeQuery.error.message} onRetry={() => void homeQuery.refetch()} />}
      {/* A list can hold works outside the library, so its section shows even when the library is empty. */}
      {sections.filter((section) => !libraryEmpty || isListSection(section)).map((section) => isListSection(section) ? (
        <HomeListSection
          className={sectionClassName(homeSectionId(section))}
          key={homeSectionId(section)}
          ref={sectionRef(homeSectionId(section))}
          section={section}
          onOpenCatalog={onOpenCatalog}
          onOpenWork={onOpenWork}
        />
      ) : !sectionItems.has(section.key) ? (
        // Not read yet, or a section just added while the home is read again.
        !homeQuery.isError && <PosterShelfSkeleton className={sectionClassName(section.key)} heading={<h2>{getHomeSectionLabel(t, section.key)}</h2>} key={section.key} ref={sectionRef(section.key)} />
      ) : (
        <PosterShelf
          className={sectionClassName(section.key)}
          emptyLabel={t("home.list.empty")}
          items={(sectionItems.get(section.key) ?? []).slice(0, section.limit)}
          key={section.key}
          preferences={preferences}
          quickProgress
          ref={sectionRef(section.key)}
          showNextRelease={section.key === "in_progress" || section.key === "planned"}
          showStatusSummary={!(["in_progress", "planned", "completed"] as HomeSectionKey[]).includes(section.key)}
          title={getHomeSectionLabel(t, section.key)}
          onOpenDetail={onOpenDetail}
        />
      ))}
      <Suspense fallback={<LoadingState label={t("home.screen.loadingLayout")} />}>
        <DialogPresence>{customizing && (
          <HomeLayoutDialog
            backgroundUrl={preferences.home_background_url}
            error={layoutError instanceof PartialSaveError && layoutError.completedSteps.includes("background")
              ? t("home.layout.partialSave", { error: layoutError.message })
              : layoutError?.message}
            initialSections={sections}
            pending={preferencesMutation.isPending}
            onClose={() => setCustomizing(false)}
            onSave={(next) => preferencesMutation.mutateAsync(next)}
          />
        )}</DialogPresence>
      </Suspense>
    </PageScreen>
  );
}
