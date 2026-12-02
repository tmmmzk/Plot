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
import { PartialSaveError } from "../../lib/orderedSave";
import { getHomeSectionLabel, homeSectionOptions } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { HomeSectionPreference } from "../../types/preferences";
import { ActionButton, Description, FormField, IconButton, LoadError, Notice, Select } from "../../components/ui";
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
  // Null when the sections are as the dialog opened on them.
  sections: HomeSectionPreference[] | null;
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
  /** Fails with the steps saved before the failure, such as the background before the sections. */
  onSave: (update: HomeLayoutUpdate) => Promise<unknown>;
  pending: boolean;
}) {
  const t = useT();
  // The sections as opened are what changes are told from, not the preferences as read again while the dialog is open.
  const [openedSections] = useState(initialSections);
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
    ? listsById.get(section.list_id)?.title ?? t("lists.view.title")
    : getHomeSectionLabel(t, section.key);
  const shownIds = new Set(sections.map(homeSectionId));
  const availableBuiltins = homeSectionOptions(t).filter((option) => !shownIds.has(option.key));
  const availableLists = (listsQuery.data ?? []).filter((list) => !shownIds.has(listSectionId(list.id)));
  // A select option cannot hold the wand, so smart lists get their own group.
  const listGroups = [
    { label: t("lists.view.title"), lists: availableLists.filter((list) => list.kind !== "smart") },
    { label: t("lists.metadata.smart"), lists: availableLists.filter((list) => list.kind === "smart") }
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
  const sectionsChanged = !sameHomeSections(sections, openedSections);
  const changed = backgroundUpdate.kind !== "keep" || sectionsChanged;
  const save = async () => {
    try {
      await onSave({ background: backgroundUpdate, sections: sectionsChanged ? sections : null });
    } catch (error) {
      // A background saved before the sections failed is not sent again; the error is shown from the save itself.
      if (error instanceof PartialSaveError && error.completedSteps.includes("background")) setBackgroundUpdate({ kind: "keep" });
    }
  };

  return (
    <DialogFrame
      className={dialogStyles.layoutDialog}
      closeDisabled={busy}
      dirty={changed || Boolean(backgroundFile)}
      discardDescription={t("home.layout.unsaved")}
      onBack={backgroundFile ? () => setBackgroundFile(undefined) : undefined}
      onClose={onClose}
      stage={backgroundFile ? "background-crop" : "layout"}
      title={backgroundFile ? t("home.layout.cropBackground") : t("home.layout.title")}
    >
      {backgroundFile ? (
        <ArtworkCropStage
          file={backgroundFile}
          kind="homeBackground"
          saveLabel={t("home.layout.apply")}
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
                <h2>{t("common.artwork.backdrop")}</h2>
                <Description>{t("home.layout.dithering")}</Description>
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
                  {previewUrl ? t("home.layout.replaceImage") : t("home.layout.chooseImage")}
                </ActionButton>
                {previewUrl && (
                  <ActionButton
                    disabled={busy}
                    onClick={() => { setSelectionError(""); setBackgroundUpdate({ kind: "remove" }); }}
                    size="compact"
                    variant="danger"
                  >
                    <FontAwesomeIcon icon={faTrashCan} />
                    {t("home.layout.remove")}
                  </ActionButton>
                )}
                {backgroundUpdate.kind !== "keep" && (
                  <ActionButton
                    disabled={busy}
                    onClick={() => { setSelectionError(""); setBackgroundUpdate({ kind: "keep" }); }}
                    size="compact"
                  >
                    <FontAwesomeIcon icon={faRotateLeft} />
                    {t("home.layout.undo")}
                  </ActionButton>
                )}
              </div>
            </div>
            <div className={dialogStyles.backgroundPreview}>
              {previewUrl ? <img alt={t("home.layout.preview")} src={previewUrl} /> : <span>{t("home.layout.noBackground")}</span>}
            </div>
            {selectionError && <Notice state="error">{selectionError}</Notice>}
          </section>

          <section className={dialogStyles.sectionsEditor}>
            <div className={dialogStyles.layoutSectionHeading}><h2>{t("home.layout.sections")}</h2></div>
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
              <FormField label={t("home.layout.newSection")}>{(id) => <Select aria-label={t("home.layout.addSection")} disabled={busy || full || !available.length} id={id} onChange={(event) => setChosenId(event.target.value)} value={nextId}>
                {!available.length && <option>{t("home.layout.noSections")}</option>}
                {availableBuiltins.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                {listGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.lists.map((list) => <option key={list.id} value={listSectionId(list.id)}>{list.title}</option>)}
                  </optgroup>
                ))}
              </Select>}</FormField>
              <ActionButton disabled={busy || full || !nextId} onClick={() => nextId && setSections((current) => [...current, newHomeSection(nextId)])} type="button"><FontAwesomeIcon icon={faPlus} />{t("detail.catalog.add")}</ActionButton>
            </div>
            {/* Without the lists, a list's section goes by the plain name and no list is offered to add. */}
            {listsQuery.isError && <LoadError disabled={listsQuery.isFetching} message={listsQuery.error.message} onRetry={() => void listsQuery.refetch()} />}
            {full && <Notice>{t("home.layout.maxSections", { max: MAX_HOME_SECTIONS })}</Notice>}
          </section>
          {error && <Notice state="error">{error}</Notice>}
          <div className={dialogStyles.layoutActions}>
            <ActionButton variant="primary" disabled={busy || !changed} loading={pending} loadingLabel={t("common.artworkCropStage.saving")} onClick={() => void save()} type="button">{t("common.artworkFocusStage.save")}</ActionButton>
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
  const t = useT();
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
        label={t("home.layout.move", { label: label })}
        title={t("home.layout.reorder")}
      >
        <FontAwesomeIcon icon={faGripVertical} />
      </IconButton>
      <strong>{label}{smart && <SmartListMark />}</strong>
      <label className={dialogStyles.layoutLimit}>
        <input
          aria-label={t("home.layout.limit", { label: label })}
          disabled={disabled}
          max={30}
          min={1}
          onChange={(event) => onLimitChange(clampNumber(Number(event.target.value), 1, 30))}
          type="number"
          value={section.limit}
        />
        <span aria-hidden="true">{t("home.layout.countUnit")}</span>
      </label>
      <div className={dialogStyles.layoutRowActions}>
        <IconButton disabled={disabled} label={t("home.layout.removeSection")} onClick={onRemove} title={t("home.layout.removeSection")}><FontAwesomeIcon icon={faXmark} /></IconButton>
      </div>
    </article>
  );
}
