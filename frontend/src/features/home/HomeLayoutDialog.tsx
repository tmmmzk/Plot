import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { faGripVertical, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { clampNumber, getHomeSectionLabel, homeSectionOptions } from "../../lib/media";
import type { HomeSectionKey, HomeSectionPreference } from "../../types";
import { ActionButton, IconButton, Notice } from "../../components/ui";

export default function HomeLayoutDialog({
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
      <ActionButton variant="primary" className="saveButton homeLayoutSave" loading={pending} loadingLabel="저장 중" onClick={() => onSave(sections)} size="large" type="button">저장</ActionButton>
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
