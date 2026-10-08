import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faSliders } from "@fortawesome/free-solid-svg-icons";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { deleteHomeBackground, updatePreferences, uploadHomeBackground } from "../../api/auth";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { getHomeSectionItems } from "../../lib/librarySelectors";
import { defaultPreferences, getHomeSectionLabel } from "../../lib/mediaDefinitions";
import { PosterShelf } from "../../components/poster/PosterCards";
import { LibraryEmptyState } from "../library/LibraryEmptyState";
import type { HomeSectionKey, HomeSectionPreference, UserPreferences } from "../../types/preferences";
import type { LibraryRecord } from "../../types/library";
import type { ListItemOpeners } from "../lists/openListItem";
import type { HomeLayoutUpdate } from "./HomeLayoutDialog";
import { HomeListSection } from "./HomeListSection";
import { homeSectionId, isListSection } from "./homeSections";
import { IconButton, LoadingSpinner, PageHeading, PosterShelfSkeleton } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";

const HomeLayoutDialog = lazy(() => import("./HomeLayoutDialog"));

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
    <section className="pageScreen homeScreen">
      <PageHeading
        actions={<IconButton className="pageHeadingAction" label="홈 구성 편집" onClick={() => { preferencesMutation.reset(); setCustomizing(true); }} title="홈 구성 편집"><FontAwesomeIcon icon={faSliders} /></IconButton>}
        title="홈"
      />
      {loading && sections.slice(0, 2).map((section, index) => (
        <PosterShelfSkeleton
          announce={index === 0}
          count={7}
          key={homeSectionId(section)}
          layout="rail"
          quickProgress={!isListSection(section)}
          title={isListSection(section) ? undefined : getHomeSectionLabel(section.key)}
        />
      ))}
      {!loading && !library.length && <LibraryEmptyState onOpenDiscover={onOpenDiscover} />}
      {/* A list can hold works outside the library, so its section shows even when the library is empty. */}
      {!loading && sections.filter((section) => library.length || isListSection(section)).map((section: HomeSectionPreference) => isListSection(section) ? (
        <HomeListSection key={homeSectionId(section)} section={section} onOpenCatalog={onOpenCatalog} onOpenWork={onOpenWork} />
      ) : (
        <PosterShelf
          emptyLabel="항목이 없습니다"
          items={(sectionItems.get(section.key) ?? []).slice(0, section.limit)}
          key={section.key}
          loading={false}
          preferences={preferences}
          quickProgress
          showNextRelease={section.key === "in_progress" || section.key === "planned"}
          showStatusSummary={!(["in_progress", "planned", "completed"] as HomeSectionKey[]).includes(section.key)}
          title={getHomeSectionLabel(section.key)}
          onOpenDetail={onOpenDetail}
        />
      ))}
      <Suspense fallback={<div className="sectionLoading"><LoadingSpinner label="홈 구성 화면을 불러오는 중입니다" /></div>}>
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
    </section>
  );
}
