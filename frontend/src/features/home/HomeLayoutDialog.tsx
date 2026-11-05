import { useT } from "../../i18n";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, sortableKeyboardCoordinates, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { faImage, faGripVertical, faPlus, faRotateLeft, faTrashCan, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ArtworkCropStage } from "../../components/artwork/ArtworkCropStage";
import { useObjectUrl } from "../../components/artwork/imageProcessing";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { listMediaLists } from "../../api/lists";
import { artworkSelectionError } from "../../lib/artwork";
import { clampNumber } from "../../lib/format";
import { getHomeSectionLabel, homeSectionOptions } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { HomeSectionPreference } from "../../types/preferences";
import { ActionButton, Description, FormField, IconButton, Notice, Select } from "../../components/ui";
import { SmartListMark } from "../lists/SmartListMark";
import { canAddHomeSection, homeSectionId, isListSection, listSectionId, MAX_HOME_SECTIONS, newHomeSection, sameHomeSections } from "./homeSections";
import { cx } from "../../lib/cx";
import dialogStyles from "./home-dialog.module.css";

type HomeBackgroundUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File };

export type HomeLayoutUpdate = {
  background: HomeBackgroundUpdate;
  sections: HomeSectionPreference[];
};

export default function HomeLayoutDialog({
  backgroundUrl,
  error,
  initialSections,
  onClose,
  onSave,
  pending
}: {
  backgroundUrl: string;
  error?: string;
  initialSections: HomeSectionPreference[];
  onClose: () => void;
  onSave: (update: HomeLayoutUpdate) => void;
  pending: boolean;
}) {
  const t = useT();
  const [sections, setSections] = useState(() => initialSections.map((section) => ({ ...section })));
  const [backgroundFile, setBackgroundFile] = useState<File>();
  const [backgroundUpdate, setBackgroundUpdate] = useState<HomeBackgroundUpdate>({ kind: "keep" });
  const replacementPreviewUrl = useObjectUrl(backgroundUpdate.kind === "replace" ? backgroundUpdate.file : undefined);
  const [cropProcessing, setCropProcessing] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const busy = pending || cropProcessing;
  const backgroundInputRef = useRef<HTMLInputElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const listsQuery = useQuery({ queryKey: queryKeys.lists.all, queryFn: ({ signal }) => listMediaLists(signal) });
  const listsById = new Map((listsQuery.data ?? []).map((list) => [list.id, list]));
  const sectionLabel = (section: HomeSectionPreference) => isListSection(section)
    ? listsById.get(section.list_id)?.title ?? "리스트"
    : getHomeSectionLabel(t, section.key);
  const shownIds = new Set(sections.map(homeSectionId));
  const availableBuiltins = homeSectionOptions(t).filter((option) => !shownIds.has(option.key));
  const availableLists = (listsQuery.data ?? []).filter((list) => !shownIds.has(listSectionId(list.id)));
  // A select option cannot hold the wand, so smart lists get their own group.
  const listGroups = [
    { label: "리스트", lists: availableLists.filter((list) => list.kind !== "smart") },
    { label: "스마트 리스트", lists: availableLists.filter((list) => list.kind === "smart") }
  ].filter((group) => group.lists.length);
  const available = [...availableBuiltins.map((option) => option.key), ...availableLists.map((list) => listSectionId(list.id))];
  const [chosenId, setChosenId] = useState("");
  // Once added, a choice leaves the menu, and the next one still offered takes its place.
  const nextId = available.includes(chosenId) ? chosenId : available[0] ?? "";
  const full = !canAddHomeSection(sections);

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (busy || !over || active.id === over.id) return;
    setSections((current) => {
      const source = current.findIndex((item) => homeSectionId(item) === active.id);
      const target = current.findIndex((item) => homeSectionId(item) === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };

  const selectBackground = (file?: File) => {
    if (!file) return;
    setSelectionError("");
    const validationError = artworkSelectionError(file);
    if (validationError) {
      setSelectionError(validationError);
      return;
    }
    setBackgroundFile(file);
  };
  const previewUrl = backgroundUpdate.kind === "replace"
    ? replacementPreviewUrl
    : backgroundUpdate.kind === "remove" ? "" : backgroundUrl;
  const changed = backgroundUpdate.kind !== "keep" || !sameHomeSections(sections, initialSections);

  return (
    <DialogFrame
      className={dialogStyles.layoutDialog}
      closeDisabled={busy}
      dirty={changed || Boolean(backgroundFile)}
      discardDescription="홈 구성 변경은 저장되지 않습니다."
      onBack={backgroundFile ? () => setBackgroundFile(undefined) : undefined}
      onClose={onClose}
      stage={backgroundFile ? "background-crop" : "layout"}
      title={backgroundFile ? "홈 배경 자르기" : "홈 구성"}
    >
      {backgroundFile ? (
        <ArtworkCropStage
          file={backgroundFile}
          kind="homeBackground"
          saveLabel="변경 적용"
          saving={false}
          onProcessingChange={setCropProcessing}
          onCancel={() => setBackgroundFile(undefined)}
          onSave={async (file) => {
            setBackgroundUpdate({ kind: "replace", file });
            setBackgroundFile(undefined);
          }}
        />
      ) : (
        <>
          <section className={dialogStyles.backgroundEditor}>
            <div className={dialogStyles.layoutSectionHeading}>
              <div className={dialogStyles.layoutSectionCopy}>
                <h2>배경</h2>
                <Description>업로드 된 이미지는 디더링 처리 되어 표시됩니다.</Description>
              </div>
              <div className={dialogStyles.backgroundActions}>
                <input
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(event) => {
                    selectBackground(event.target.files?.[0]);
                    event.currentTarget.value = "";
                  }}
                  ref={backgroundInputRef}
                  type="file"
                />
                <ActionButton disabled={busy} onClick={() => backgroundInputRef.current?.click()} size="compact">
                  <FontAwesomeIcon icon={faImage} />
                  {previewUrl ? "이미지 교체" : "이미지 선택"}
                </ActionButton>
                {previewUrl && (
                  <ActionButton
                    disabled={busy}
                    onClick={() => { setSelectionError(""); setBackgroundUpdate({ kind: "remove" }); }}
                    size="compact"
                    variant="danger"
                  >
                    <FontAwesomeIcon icon={faTrashCan} />
                    제거
                  </ActionButton>
                )}
                {backgroundUpdate.kind !== "keep" && (
                  <ActionButton
                    disabled={busy}
                    onClick={() => { setSelectionError(""); setBackgroundUpdate({ kind: "keep" }); }}
                    size="compact"
                  >
                    <FontAwesomeIcon icon={faRotateLeft} />
                    변경 취소
                  </ActionButton>
                )}
              </div>
            </div>
            <div className={dialogStyles.backgroundPreview}>
              {previewUrl ? <img alt="홈 배경 미리보기" src={previewUrl} /> : <span>설정된 배경이 없습니다</span>}
            </div>
            {selectionError && <Notice state="error">{selectionError}</Notice>}
          </section>

          <section className={dialogStyles.sectionsEditor}>
            <div className={dialogStyles.layoutSectionHeading}><h2>홈 섹션</h2></div>
            <DndContext collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} sensors={sensors} onDragEnd={handleDragEnd}>
              <SortableContext items={sections.map(homeSectionId)} strategy={verticalListSortingStrategy}>
                <div className={dialogStyles.layoutRows}>
                  {sections.map((section) => (
                    <SortableHomeSection
                      key={homeSectionId(section)}
                      disabled={busy}
                      label={sectionLabel(section)}
                      section={section}
                      smart={isListSection(section) && listsById.get(section.list_id)?.kind === "smart"}
                      onLimitChange={(limit) => setSections((current) => current.map((item) => homeSectionId(item) === homeSectionId(section) ? { ...item, limit } : item))}
                      onRemove={() => setSections((current) => current.filter((item) => homeSectionId(item) !== homeSectionId(section)))}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
            <div className={dialogStyles.layoutAdd}>
              <FormField label="새 섹션">{(id) => <Select aria-label="추가할 홈 섹션" disabled={busy || full || !available.length} id={id} onChange={(event) => setChosenId(event.target.value)} value={nextId}>
                {!available.length && <option>추가할 섹션 없음</option>}
                {availableBuiltins.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                {listGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.lists.map((list) => <option key={list.id} value={listSectionId(list.id)}>{list.title}</option>)}
                  </optgroup>
                ))}
              </Select>}</FormField>
              <ActionButton disabled={busy || full || !nextId} onClick={() => nextId && setSections((current) => [...current, newHomeSection(nextId)])} type="button"><FontAwesomeIcon icon={faPlus} />추가</ActionButton>
            </div>
            {full && <Notice>홈 섹션은 {MAX_HOME_SECTIONS}개까지 둘 수 있습니다. 새로 추가하려면 하나를 지워 주세요.</Notice>}
          </section>
          {error && <Notice state="error">{error}</Notice>}
          <div className={dialogStyles.layoutActions}>
            <ActionButton variant="primary" disabled={busy || !changed} loading={pending} loadingLabel="저장 중" onClick={() => onSave({ background: backgroundUpdate, sections })} type="button">저장</ActionButton>
          </div>
        </>
      )}
    </DialogFrame>
  );
}

function SortableHomeSection({
  disabled,
  label,
  onLimitChange,
  onRemove,
  section,
  smart
}: {
  disabled: boolean;
  label: string;
  onLimitChange: (limit: number) => void;
  onRemove: () => void;
  section: HomeSectionPreference;
  smart: boolean;
}) {
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } = useSortable({ id: homeSectionId(section), disabled });
  return (
    <article
      className={cx(dialogStyles.layoutRow, isDragging ? dialogStyles.dragging : "")}
      ref={setNodeRef}
      style={{ transform: DndCss.Transform.toString(transform), transition }}
    >
      <IconButton
        {...attributes}
        {...listeners}
        className={dialogStyles.layoutHandle}
        disabled={disabled}
        label={`${label} 순서 이동`}
        title="순서 변경"
      >
        <FontAwesomeIcon icon={faGripVertical} />
      </IconButton>
      <strong>{label}{smart && <SmartListMark />}</strong>
      <label className={dialogStyles.layoutLimit}>
        <input
          aria-label={`${label} 표시 개수`}
          disabled={disabled}
          max={30}
          min={1}
          onChange={(event) => onLimitChange(clampNumber(Number(event.target.value), 1, 30))}
          type="number"
          value={section.limit}
        />
        <span aria-hidden="true">개</span>
      </label>
      <div className={dialogStyles.layoutRowActions}>
        <IconButton disabled={disabled} label="홈에서 제거" onClick={onRemove} title="홈에서 제거"><FontAwesomeIcon icon={faXmark} /></IconButton>
      </div>
    </article>
  );
}
