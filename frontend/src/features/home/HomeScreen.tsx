import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faSliders } from "@fortawesome/free-solid-svg-icons";
import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { deleteHomeBackground, updatePreferences, uploadHomeBackground } from "../../api/auth";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { getHomeSectionItems } from "../../lib/librarySelectors";
import { defaultPreferences, getHomeSectionLabel } from "../../lib/mediaDefinitions";
import { PosterShelf } from "../../components/poster/PosterCards";
import { LibraryEmptyState } from "../library/LibraryEmptyState";
import type { HomeSectionKey, UserPreferences } from "../../types/preferences";
import type { LibraryRecord } from "../../types/library";
import type { ListItemOpeners } from "../lists/openListItem";
import type { HomeLayoutUpdate } from "./HomeLayoutDialog";
import { HomeListSection } from "./HomeListSection";
import { homeSectionId, isListSection } from "./homeSections";
import { LoadingState, PageHeading, PageHeadingAction, PageScreen, PosterShelfSkeleton } from "../../components/ui";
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
  library,
  loading,
  onOpenCatalog,
  onOpenDiscover,
  onOpenDetail,
  onOpenWork,
  preferences
}: ListItemOpeners & {
  library: LibraryRecord[];
  loading: boolean;
  onOpenDiscover: () => void;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const { over, screenRef, sectionRef } = useSectionsOverBackground();
  const overArtwork = useOverArtwork();
  const sectionClassName = (id: string) => (overArtwork && over.has(id) ? homeStyles.overBackground : undefined);
  const [customizing, setCustomizing] = useState(false);
  const sections = preferences.home_sections ?? defaultPreferences.home_sections;
  const sectionOrderRef = useRef(new Map<HomeSectionKey, number[]>());
  const sectionItems = useMemo(() => {
    const result = new Map<HomeSectionKey, LibraryRecord[]>();

    // Built-in sections keep each card in place as records change; a list section shows the list's own order.
    sections.forEach((section) => {
      if (isListSection(section)) return;
      const sortedItems = getHomeSectionItems(library, section);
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
  }, [library, sections]);
  const preferencesMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: async ({ background, sections }: HomeLayoutUpdate) => {
      if (background.kind === "replace") await uploadHomeBackground(background.file);
      if (background.kind === "remove") await deleteHomeBackground();
      return updatePreferences({ home_sections: sections });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.preferences, updated);
      setCustomizing(false);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.preferences })
  });

  return (
    <PageScreen className={cx(libraryStyles.emptyStateScreen, homeStyles.screen, overArtwork && homeStyles.overArtwork)} ref={screenRef}>
      <PageHeading
        actions={<PageHeadingAction label="홈 구성 편집" onClick={() => { preferencesMutation.reset(); setCustomizing(true); }} title="홈 구성 편집"><FontAwesomeIcon icon={faSliders} /></PageHeadingAction>}
        title="홈"
      />
      {loading && sections.slice(0, 2).map((section, index) => (
        <PosterShelfSkeleton
          announce={index === 0}
          className={sectionClassName(homeSectionId(section))}
          count={7}
          key={homeSectionId(section)}
          layout="rail"
          quickProgress={!isListSection(section)}
          ref={sectionRef(homeSectionId(section))}
          title={isListSection(section) ? undefined : getHomeSectionLabel(section.key)}
        />
      ))}
      {!loading && !library.length && <LibraryEmptyState onOpenDiscover={onOpenDiscover} />}
      {/* A list can hold works outside the library, so its section shows even when the library is empty. */}
      {!loading && sections.filter((section) => library.length || isListSection(section)).map((section) => isListSection(section) ? (
        <HomeListSection
          className={sectionClassName(homeSectionId(section))}
          key={homeSectionId(section)}
          ref={sectionRef(homeSectionId(section))}
          section={section}
          onOpenCatalog={onOpenCatalog}
          onOpenWork={onOpenWork}
        />
      ) : (
        <PosterShelf
          className={sectionClassName(section.key)}
          emptyLabel="항목이 없습니다"
          items={(sectionItems.get(section.key) ?? []).slice(0, section.limit)}
          key={section.key}
          loading={false}
          preferences={preferences}
          quickProgress
          ref={sectionRef(section.key)}
          showNextRelease={section.key === "in_progress" || section.key === "planned"}
          showStatusSummary={!(["in_progress", "planned", "completed"] as HomeSectionKey[]).includes(section.key)}
          title={getHomeSectionLabel(section.key)}
          onOpenDetail={onOpenDetail}
        />
      ))}
      <Suspense fallback={<LoadingState label="홈 구성 화면을 불러오는 중입니다" />}>
        <DialogPresence>{customizing && (
          <HomeLayoutDialog
            backgroundUrl={preferences.home_background_url}
            error={preferencesMutation.error?.message}
            initialSections={sections}
            pending={preferencesMutation.isPending}
            onClose={() => setCustomizing(false)}
            onSave={(next) => preferencesMutation.mutate(next)}
          />
        )}</DialogPresence>
      </Suspense>
    </PageScreen>
  );
}
