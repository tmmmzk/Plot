import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, type DragStartEvent, useSensor, useSensors } from "@dnd-kit/core";
import { useEffect, useMemo, useState } from "react";

import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, ButtonRow, FormField, FormFieldGroup, Notice, PageHeading, PageScreen, SegmentedControl, Select, Slider, TextInput } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { BackgroundPicker } from "./BackgroundPicker";
import { CellPoster, CollageBoard } from "./CollageBoard";
import { CollageExportDialog } from "./CollageExportDialog";
import { CollageFillDialog } from "./CollageFillDialog";
import { loadCollageDraft, saveCollageDraft } from "./collageDraft";
import { FoldSection } from "./FoldSection";
import { collageLayout } from "./collageImage";
import {
  type BoardWork, type CollageCells, type CollageSettings, type CollageTitles, type HeadingAlign,
  clearCell, collageRanges, emptyCollageCells, fillCells, placeWork, removeWork, swapCells
} from "./collageModel";
import { shelfDropId, WorkShelf } from "./WorkShelf";
import styles from "./tools.module.css";

type CollageDialog = { kind: "fill" } | { kind: "export" } | { kind: "clear" } | null;
type SidePanel = "works" | "settings";
type DragData = { work: BoardWork | null; index?: number };
type RangeKey = Exclude<keyof typeof collageRanges, "grid">;

const gridSizes = Array.from({ length: collageRanges.grid.max - collageRanges.grid.min + 1 }, (_, index) => collageRanges.grid.min + index);

export function CollageScreen({ library, loadingLibrary, preferences }: { library: LibraryRecord[]; loadingLibrary: boolean; preferences: UserPreferences }) {
  const { showToast } = useToast();
  const [draft] = useState(loadCollageDraft);
  const [settings, setSettings] = useState<CollageSettings>(draft.settings);
  const [cells, setCells] = useState<CollageCells>(draft.cells);
  const [dialog, setDialog] = useState<CollageDialog>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [sidePanel, setSidePanel] = useState<SidePanel>("works");
  const [dragging, setDragging] = useState<BoardWork | null>(null);
  useEffect(() => saveCollageDraft({ settings, cells }), [cells, settings]);
  const visible = settings.columns * settings.rows;
  const visibleCells = useMemo(() => cells.slice(0, visible), [cells, visible]);
  const placedKeys = useMemo(() => new Set(cells.flatMap((cell) => cell ? [cell.key] : [])), [cells]);
  const visibleCount = visibleCells.filter(Boolean).length;
  const hiddenCount = placedKeys.size - visibleCount;
  const layout = collageLayout(settings);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor)
  );
  const update = <K extends keyof CollageSettings>(key: K, value: CollageSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));
  const slider = (key: RangeKey, label: string) => (
    <Slider label={label} max={collageRanges[key].max} min={collageRanges[key].min} step={collageRanges[key].step} value={settings[key]} onChange={(value) => update(key, value)} />
  );
  const gridSelect = (key: "columns" | "rows", label: string) => (
    <FormField label={label}>
      {(id) => <Select id={id} value={settings[key]} onChange={(event) => update(key, Number(event.target.value))}>
        {gridSizes.map((size) => <option key={size} value={size}>{size}</option>)}
      </Select>}
    </FormField>
  );

  // A work already on the board comes off it; any other goes into the chosen empty cell or the first one.
  const toggle = (work: BoardWork) => {
    if (placedKeys.has(work.key)) {
      setCells((current) => removeWork(current, work.key));
      return;
    }
    const target = selected !== null && selected < visible && !cells[selected] ? selected : cells.findIndex((cell, index) => index < visible && !cell);
    if (target < 0) {
      showToast("빈 칸이 없습니다. 판을 키우거나 작품을 빼 주세요.", "error");
      return;
    }
    setCells((current) => placeWork(current, target, work));
    setSelected(null);
  };
  const handleDragStart = ({ active }: DragStartEvent) => setDragging((active.data.current as DragData | undefined)?.work ?? null);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const from = active.data.current as DragData | undefined;
    if (!from?.work || !over) return;
    if (over.id === shelfDropId) {
      if (from.index !== undefined) setCells((current) => clearCell(current, from.index!));
      return;
    }
    const to = (over.data.current as { index?: number } | undefined)?.index;
    if (to === undefined || to === from.index) return;
    setCells((current) => from.index !== undefined ? swapCells(current, from.index, to) : placeWork(current, to, from.work!));
  };

  return (
    <PageScreen className={styles.collageScreen}>
      <PageHeading
        actions={(
          <ButtonRow className={styles.boardActions}>
            <ActionButton onClick={() => setDialog({ kind: "fill" })}>한 번에 채우기</ActionButton>
            <ActionButton disabled={!placedKeys.size} onClick={() => setDialog({ kind: "clear" })}>비우기</ActionButton>
            <ActionButton disabled={!visibleCount} onClick={() => setDialog({ kind: "export" })} variant="primary">이미지 만들기</ActionButton>
          </ButtonRow>
        )}
        className={styles.collageHeading}
        title="콜라주"
      />
      <DndContext sensors={sensors} onDragCancel={() => setDragging(null)} onDragEnd={handleDragEnd} onDragStart={handleDragStart}>
        <div className={styles.workspace}>
          <SegmentedControl<SidePanel>
            ariaLabel="옆 칸에 보일 것"
            className={styles.sideTabs}
            options={[{ label: "작품", value: "works" }, { label: "설정", value: "settings" }]}
            value={sidePanel}
            onChange={setSidePanel}
          />
          <WorkShelf
            className={cx(styles.shelfPanel, sidePanel !== "works" && styles.sideHidden)}
            library={library}
            loadingLibrary={loadingLibrary}
            onToggle={toggle}
            placedKeys={placedKeys}
            preferences={preferences}
          />
          <CollageBoard
            cells={visibleCells}
            layout={layout}
            onRemove={(index) => setCells((current) => clearCell(current, index))}
            onSelect={(index) => setSelected((current) => current === index ? null : index)}
            selected={selected}
            settings={settings}
          />
          <aside aria-label="콜라주 설정" className={cx(styles.settingsPanel, sidePanel !== "settings" && styles.sideHidden)}>
            <FoldSection title="판">
              <div className={styles.sizeRow}>
                {gridSelect("columns", "가로")}
                {gridSelect("rows", "세로")}
              </div>
              {hiddenCount > 0 && <Notice>판 밖에 작품 {hiddenCount}개가 있습니다. 판을 키우면 다시 보입니다.</Notice>}
              {slider("gap", "간격")}
            </FoldSection>
            <FoldSection title="포스터">
              {slider("posterRadius", "모서리")}
              <FormFieldGroup label="작품 제목">
                <SegmentedControl<CollageTitles> ariaLabel="작품 제목" options={[{ label: "숨기기", value: "none" }, { label: "포스터 아래", value: "below" }]} value={settings.titles} onChange={(value) => update("titles", value)} />
              </FormFieldGroup>
            </FoldSection>
            <FoldSection title="배경">
              <BackgroundPicker value={settings.background} onChange={(value) => update("background", value)} />
              {slider("padding", "여백")}
              {slider("backgroundRadius", "모서리")}
            </FoldSection>
            <FoldSection title="제목">
              <TextInput aria-label="제목" maxLength={60} placeholder="예: 올해의 애니" value={settings.heading} onChange={(event) => update("heading", event.target.value)} />
              {slider("headingSize", "글자 크기")}
              <FormFieldGroup label="정렬">
                <SegmentedControl<HeadingAlign> ariaLabel="제목 정렬" options={[{ label: "왼쪽", value: "left" }, { label: "가운데", value: "center" }, { label: "오른쪽", value: "right" }]} value={settings.headingAlign} onChange={(value) => update("headingAlign", value)} />
              </FormFieldGroup>
            </FoldSection>
          </aside>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging && <div className={styles.dragPoster}><CellPoster work={dragging} /></div>}
        </DragOverlay>
      </DndContext>
      <DialogPresence>
        {dialog?.kind === "fill" ? <CollageFillDialog
          library={library}
          onClose={() => setDialog(null)}
          onFill={(works) => {
            const result = fillCells(cells, visible, works);
            setCells(result.cells);
            return result;
          }}
        /> : dialog?.kind === "export" ? <CollageExportDialog cells={visibleCells} onClose={() => setDialog(null)} settings={settings} />
          : dialog?.kind === "clear" ? (
            <DialogFrame onClose={() => setDialog(null)} size="compact" title="비우기">
              <DestructiveActionConfirm
                confirmLabel="비우기"
                description={`판에 담은 작품 ${placedKeys.size}개를 모두 뺍니다. 설정은 그대로입니다.`}
                loading={false}
                onConfirm={() => {
                  setCells(emptyCollageCells());
                  setDialog(null);
                }}
              />
            </DialogFrame>
          ) : null}
      </DialogPresence>
    </PageScreen>
  );
}
