import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import { faImage, faGripVertical, faPlus, faTrashCan, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { deleteHomeBackground, uploadHomeBackground } from "../../api";
import { preferencesMutationScope } from "../../lib/preferences";
import { ArtworkCropStage } from "../../components/artwork/ArtworkCropStage";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { artworkSelectionError } from "../../lib/artwork";
import { clampNumber, getHomeSectionLabel, homeSectionOptions } from "../../lib/media";
import type { HomeSectionKey, HomeSectionPreference } from "../../types";
import { ActionButton, IconButton, Notice } from "../../components/ui";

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
  onSave: (sections: HomeSectionPreference[]) => void;
  pending: boolean;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [sections, setSections] = useState(() => initialSections.map((section) => ({ ...section })));
  const [backgroundFile, setBackgroundFile] = useState<File>();
  const [cropProcessing, setCropProcessing] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const backgroundMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: (file: File | null) => file ? uploadHomeBackground(file) : deleteHomeBackground(),
    onSuccess: (updated, file) => {
      queryClient.setQueryData(["preferences"], updated);
      showToast(file ? "홈 배경을 변경했습니다" : "홈 배경을 제거했습니다");
    }
  });
  const backgroundPending = backgroundMutation.isPending;
  const backgroundError = backgroundMutation.error?.message;
  const busy = pending || backgroundPending || cropProcessing;
  const backgroundInputRef = useRef<HTMLInputElement>(null);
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
    if (busy || !over || active.id === over.id) return;
    setSections((current) => {
      const source = current.findIndex((item) => item.key === active.id);
      const target = current.findIndex((item) => item.key === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };

  const selectBackground = (file?: File) => {
    if (!file) return;
    setSelectionError("");
    backgroundMutation.reset();
    const validationError = artworkSelectionError(file);
    if (validationError) {
      setSelectionError(validationError);
      return;
    }
    setBackgroundFile(file);
  };

  return (
    <DialogFrame
      className="homeLayoutDialog"
      closeDisabled={busy}
      onBack={backgroundFile ? () => setBackgroundFile(undefined) : undefined}
      onClose={onClose}
      title={backgroundFile ? "홈 배경 자르기" : "홈 구성"}
    >
      {backgroundFile ? (
        <ArtworkCropStage
          error={backgroundError}
          file={backgroundFile}
          kind="homeBackground"
          saving={backgroundPending}
          onProcessingChange={setCropProcessing}
          onCancel={() => setBackgroundFile(undefined)}
          onSave={async (file) => {
            await backgroundMutation.mutateAsync(file);
            setBackgroundFile(undefined);
          }}
        />
      ) : (
        <>
          <section className="homeBackgroundEditor">
            <div className="homeLayoutSectionHeading">
              <div className="settingsSectionHeadingCopy">
                <h2>배경</h2>
                <p className="settingsDescription">업로드한 사진은 디더링 처리 되어 상단 배경으로 표시됩니다. 업로드 이후 바로 저장됩니다.</p>
              </div>
              <div className="homeBackgroundActions">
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
                  {backgroundUrl ? "이미지 교체" : "이미지 선택"}
                </ActionButton>
                {backgroundUrl && (
                  <ActionButton
                    loading={backgroundPending}
                    disabled={busy}
                    loadingLabel="제거 중"
                    onClick={() => { setSelectionError(""); backgroundMutation.mutate(null); }}
                    size="compact"
                    variant="danger"
                  >
                    <FontAwesomeIcon icon={faTrashCan} />
                    제거
                  </ActionButton>
                )}
              </div>
            </div>
            <div className="homeBackgroundPreview">
              {backgroundUrl ? <img alt="현재 홈 배경 미리보기" src={backgroundUrl} /> : <span>설정된 배경이 없습니다</span>}
            </div>
            {(selectionError || backgroundError) && <Notice state="error">{selectionError || backgroundError}</Notice>}
          </section>

          <section className="homeSectionsEditor">
            <div className="homeLayoutSectionHeading"><h2>홈 섹션</h2></div>
            <DndContext collisionDetection={closestCenter} sensors={sensors} onDragEnd={handleDragEnd}>
              <SortableContext items={sections.map((section) => section.key)} strategy={verticalListSortingStrategy}>
                <div className="homeLayoutRows">
                  {sections.map((section) => (
                    <SortableHomeSection
                      key={section.key}
                      disabled={busy}
                      section={section}
                      onLimitChange={(limit) => setSections((current) => current.map((item) => item.key === section.key ? { ...item, limit } : item))}
                      onRemove={() => setSections((current) => current.filter((item) => item.key !== section.key))}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
            <div className="homeLayoutAdd">
              <label><span>새 섹션</span><select aria-label="추가할 홈 섹션" disabled={busy || !available.length} onChange={(event) => setNextKey(event.target.value as HomeSectionKey)} value={nextKey}>
                {available.length ? available.map((option) => <option key={option.key} value={option.key}>{option.label}</option>) : <option>추가할 섹션 없음</option>}
              </select></label>
              <ActionButton disabled={busy || !nextKey} onClick={() => nextKey && setSections((current) => [...current, { key: nextKey, limit: 12 }])} type="button"><FontAwesomeIcon icon={faPlus} />추가</ActionButton>
            </div>
          </section>
          {error && <Notice state="error">{error}</Notice>}
          <ActionButton variant="primary" className="saveButton homeLayoutSave" disabled={busy} loading={pending} loadingLabel="저장 중" onClick={() => onSave(sections)} size="large" type="button">섹션 저장</ActionButton>
        </>
      )}
    </DialogFrame>
  );
}

function SortableHomeSection({
  disabled,
  onLimitChange,
  onRemove,
  section
}: {
  disabled: boolean;
  onLimitChange: (limit: number) => void;
  onRemove: () => void;
  section: HomeSectionPreference;
}) {
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } = useSortable({ id: section.key, disabled });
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
        disabled={disabled}
        label={`${getHomeSectionLabel(section.key)} 순서 이동`}
        title="순서 변경"
      >
        <FontAwesomeIcon icon={faGripVertical} />
      </IconButton>
      <strong>{getHomeSectionLabel(section.key)}</strong>
      <label className="homeLayoutLimit">
        <input
          aria-label={`${getHomeSectionLabel(section.key)} 표시 개수`}
          disabled={disabled}
          max={30}
          min={1}
          onChange={(event) => onLimitChange(clampNumber(Number(event.target.value), 1, 30))}
          type="number"
          value={section.limit}
        />
        <span aria-hidden="true">개</span>
      </label>
      <div className="homeLayoutRowActions">
        <IconButton disabled={disabled} label="홈에서 제거" onClick={onRemove} title="홈에서 제거"><FontAwesomeIcon icon={faXmark} /></IconButton>
      </div>
    </article>
  );
}
