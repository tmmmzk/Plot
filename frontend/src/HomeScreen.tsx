import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { faGripVertical, faPlus, faSliders, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "./api";
import {
  clampNumber,
  dateTime,
  defaultPreferences,
  getHomeSectionItems,
  getHomeSectionLabel,
  homeSectionOptions
} from "./media";
import { DialogFrame } from "./DialogFrame";
import { PosterShelf } from "./PosterCards";
import type { HomeSectionKey, HomeSectionPreference, LibraryItem, UserPreferences } from "./types";
import { ActionButton, IconButton, Notice, PageHeading, PosterShelfSkeleton } from "./ui";

export function HomeScreen({
  library,
  loading,
  onOpenDetail,
  preferences,
  seasonLibrary
}: {
  library: LibraryItem[];
  loading: boolean;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  seasonLibrary: LibraryItem[];
}) {
  const queryClient = useQueryClient();
  const [customizing, setCustomizing] = useState(false);
  const sections = preferences.home_sections ?? defaultPreferences.home_sections;
  const sectionOrderRef = useRef(new Map<HomeSectionKey, number[]>());
  const seasonTrackingsByMedia = useMemo(() => {
    const latestBySeason = new Map<string, LibraryItem>();
    seasonLibrary.forEach((entry) => {
      const key = `${entry.media_id}:${entry.season_number}`;
      const current = latestBySeason.get(key);
      if (!current || entry.playthrough > current.playthrough || (entry.playthrough === current.playthrough && dateTime(entry.updated_at) > dateTime(current.updated_at))) {
        latestBySeason.set(key, entry);
      }
    });
    const grouped = new Map<number, LibraryItem[]>();
    latestBySeason.forEach((entry) => grouped.set(entry.media_id, [...(grouped.get(entry.media_id) ?? []), entry]));
    grouped.forEach((entries) => entries.sort((a, b) => (a.season_number ?? 0) - (b.season_number ?? 0)));
    return grouped;
  }, [seasonLibrary]);
  const sectionItems = useMemo(() => {
    const result = new Map<HomeSectionKey, LibraryItem[]>();

    sections.forEach((section) => {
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
      result.set(section.key, stableIds.map((id) => itemById.get(id)).filter((item): item is LibraryItem => Boolean(item)));
    });

    return result;
  }, [library, sections]);
  const preferencesMutation = useMutation({
    mutationFn: (homeSections: HomeSectionPreference[]) => updatePreferences({ home_sections: homeSections }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["preferences"], updated);
      setCustomizing(false);
    }
  });

  return (
    <section className="pageScreen homeScreen">
      <PageHeading
        actions={<IconButton className="pageHeadingAction" label="홈 구성 편집" onClick={() => setCustomizing(true)} title="홈 구성 편집"><FontAwesomeIcon icon={faSliders} /></IconButton>}
        title="홈"
      />
      {loading && sections.slice(0, 2).map((section, index) => (
        <PosterShelfSkeleton announce={index === 0} count={7} key={section.key} layout="rail" quickProgress title={getHomeSectionLabel(section.key)} />
      ))}
      {!loading && !library.length && <Notice>아무런 항목도 없어요</Notice>}
      {!loading && !!library.length && sections.map((section) => (
        <PosterShelf
          emptyLabel="항목이 없습니다"
          items={(sectionItems.get(section.key) ?? []).slice(0, section.limit)}
          key={section.key}
          loading={false}
          preferences={preferences}
          quickProgress
          seasonTrackingsByMedia={seasonTrackingsByMedia}
          title={getHomeSectionLabel(section.key)}
          onOpenDetail={onOpenDetail}
        />
      ))}
      {customizing && (
        <HomeLayoutDialog
          error={preferencesMutation.error?.message}
          initialSections={sections}
          pending={preferencesMutation.isPending}
          onClose={() => setCustomizing(false)}
          onSave={(next) => preferencesMutation.mutate(next)}
        />
      )}
    </section>
  );
}

function HomeLayoutDialog({
  error,
  initialSections,
  onClose,
  onSave,
  pending
}: {
  error?: string;
  initialSections: HomeSectionPreference[];
  onClose: () => void;
  onSave: (sections: HomeSectionPreference[]) => void;
  pending: boolean;
}) {
  const [sections, setSections] = useState(() => initialSections.map((section) => ({ ...section })));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const available = homeSectionOptions.filter((option) => !sections.some((section) => section.key === option.key));
  const [nextKey, setNextKey] = useState<HomeSectionKey | "">(available[0]?.key ?? "");

  useEffect(() => {
    if (nextKey && available.some((option) => option.key === nextKey)) return;
    setNextKey(available[0]?.key ?? "");
  }, [available, nextKey]);

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setSections((current) => {
      const source = current.findIndex((item) => item.key === active.id);
      const target = current.findIndex((item) => item.key === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };

  return (
    <DialogFrame className="homeLayoutDialog" onClose={onClose} title="홈 구성">
      <DndContext collisionDetection={closestCenter} sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={sections.map((section) => section.key)} strategy={verticalListSortingStrategy}>
          <div className="homeLayoutRows">
            {sections.map((section) => (
              <SortableHomeSection
                key={section.key}
                section={section}
                onLimitChange={(limit) => setSections((current) => current.map((item) => item.key === section.key ? { ...item, limit } : item))}
                onRemove={() => setSections((current) => current.filter((item) => item.key !== section.key))}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <div className="homeLayoutAdd">
        <label><span>새 섹션</span><select aria-label="추가할 홈 섹션" disabled={!available.length} onChange={(event) => setNextKey(event.target.value as HomeSectionKey)} value={nextKey}>
          {available.length ? available.map((option) => <option key={option.key} value={option.key}>{option.label}</option>) : <option>추가할 섹션 없음</option>}
        </select></label>
        <ActionButton disabled={!nextKey} onClick={() => nextKey && setSections((current) => [...current, { key: nextKey, limit: 12 }])} type="button"><FontAwesomeIcon icon={faPlus} />추가</ActionButton>
      </div>
      {error && <Notice state="error">{error}</Notice>}
      <ActionButton className="saveButton homeLayoutSave" loading={pending} loadingLabel="저장 중" onClick={() => onSave(sections)} size="large" type="button">저장</ActionButton>
    </DialogFrame>
  );
}

function SortableHomeSection({
  onLimitChange,
  onRemove,
  section
}: {
  onLimitChange: (limit: number) => void;
  onRemove: () => void;
  section: HomeSectionPreference;
}) {
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } = useSortable({ id: section.key });
  return (
    <article
      className={`homeLayoutRow${isDragging ? " dragging" : ""}`}
      ref={setNodeRef}
      style={{ transform: DndCss.Transform.toString(transform), transition }}
    >
      <IconButton
        {...attributes}
        {...listeners}
        className="homeLayoutHandle"
        label={`${getHomeSectionLabel(section.key)} 순서 이동`}
        title="순서 변경"
      >
        <FontAwesomeIcon icon={faGripVertical} />
      </IconButton>
      <strong>{getHomeSectionLabel(section.key)}</strong>
      <label className="homeLayoutLimit">
        <input
          aria-label={`${getHomeSectionLabel(section.key)} 표시 개수`}
          max={30}
          min={1}
          onChange={(event) => onLimitChange(clampNumber(Number(event.target.value), 1, 30))}
          type="number"
          value={section.limit}
        />
        <span aria-hidden="true">개</span>
      </label>
      <div className="homeLayoutRowActions">
        <IconButton label="홈에서 제거" onClick={onRemove} title="홈에서 제거"><FontAwesomeIcon icon={faXmark} /></IconButton>
      </div>
    </article>
  );
}
