import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, type DragStartEvent, useSensor, useSensors } from "@dnd-kit/core";
import { useEffect, useMemo, useState } from "react";

import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Description, FormField, FormFieldGroup, PageHeading, PageScreen, SegmentedControl, Select, Slider, TextInput } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { LibraryRecord } from "../../types/library";
import { BackgroundPicker } from "./BackgroundPicker";
import { CellPoster, CollageBoard } from "./CollageBoard";
import { CollageExportDialog } from "./CollageExportDialog";
import { loadCollageDraft, saveCollageDraft } from "./collageDraft";
import { FoldSection } from "./FoldSection";
import { collageLayout } from "./collageLayout";
import {
  type CollageCells, type CollageSettings, type CollageTitles, type HeadingAlign,
  cellRecords, clearCell, collageRanges, emptyCollageCells, fillCells, placeWork, removeWork, swapCells, trimCells
} from "./collageModel";
import { shelfDropId, WorkShelf } from "./WorkShelf";
import type { BoardWork } from "./workShelfModel";
import styles from "./collage.module.css";

type CollageDialog = { kind: "export" } | { kind: "clear" } | null;
type SidePanel = "works" | "settings";
type DragData = { work: BoardWork | null; index?: number };
type RangeKey = Exclude<keyof typeof collageRanges, "grid">;

const gridSizes = Array.from({ length: collageRanges.grid.max - collageRanges.grid.min + 1 }, (_, index) => collageRanges.grid.min + index);

export function CollageScreen({ library, loadingLibrary, userId }: { library: LibraryRecord[]; loadingLibrary: boolean; userId: number }) {
  const { showToast } = useToast();
  const [draft] = useState(() => loadCollageDraft(userId));
  const [settings, setSettings] = useState<CollageSettings>(draft.settings);
  const [cells, setCells] = useState<CollageCells>(draft.cells);
  const [dialog, setDialog] = useState<CollageDialog>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [sidePanel, setSidePanel] = useState<SidePanel>("works");
  const [dragging, setDragging] = useState<BoardWork | null>(null);
  useEffect(() => saveCollageDraft(userId, { settings, cells }), [cells, settings, userId]);
  const visible = settings.columns * settings.rows;
  const visibleCells = useMemo(() => cells.slice(0, visible), [cells, visible]);
  const placedKeys = useMemo(() => new Set(cells.flatMap((cell) => cell ? [cell.key] : [])), [cells]);
  const layout = collageLayout(settings);
  const records = useMemo(() => cellRecords(library), [library]);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor)
  );
  const update = <K extends keyof CollageSettings>(key: K, value: CollageSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));
  const slider = (key: RangeKey, label: string) => (
    <Slider label={label} max={collageRanges[key].max} min={collageRanges[key].min} step={collageRanges[key].step} value={settings[key]} onChange={(value) => update(key, value)} />
  );
  // A smaller grid takes the works past it off the board.
  const resize = (key: "columns" | "rows", value: number) => {
    const next = { ...settings, [key]: value };
    setSettings(next);
    setCells((current) => trimCells(current, next.columns * next.rows));
  };
  const gridSelect = (key: "columns" | "rows", label: string) => (
    <FormField label={label}>
      {(id) => <Select id={id} value={settings[key]} onChange={(event) => resize(key, Number(event.target.value))}>
        {gridSizes.map((size) => <option key={size} value={size}>{size}</option>)}
      </Select>}
    </FormField>
  );

  // A work on the board comes off it; any other goes into the chosen empty cell or the first one.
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
  // A group fills the empty cells in view in its order, skipping works already there.
  const fill = (works: BoardWork[]) => {
    const { cells: next, added, leftOver } = fillCells(cells, visible, works);
    setCells(next);
    if (!added) showToast(leftOver ? "빈 칸이 없습니다" : "새로 넣을 작품이 없습니다", "error");
    else showToast(leftOver ? `${added + leftOver}개 중 ${added}개를 채웠습니다` : `${added}개를 채웠습니다`);
  };
  const handleDragStart = ({ active }: DragStartEvent) => setDragging((active.data.current as DragData | undefined)?.work ?? null);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const from = active.data.current as DragData | undefined;
    if (!from?.work || !over) return;
    const { index, work } = from;
    if (over.id === shelfDropId) {
      if (index !== undefined) setCells((current) => clearCell(current, index));
      return;
    }
    const to = (over.data.current as { index?: number } | undefined)?.index;
    if (to === undefined || to === index) return;
    setCells((current) => index !== undefined ? swapCells(current, index, to) : placeWork(current, to, work));
  };

  return (
    <PageScreen className={styles.collageScreen}>
      <PageHeading
        actions={<ActionButton disabled={!placedKeys.size} onClick={() => setDialog({ kind: "export" })} variant="primary">이미지 만들기</ActionButton>}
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
            onFill={fill}
            onToggle={toggle}
            placedKeys={placedKeys}
          />
          <CollageBoard
            cells={visibleCells}
            layout={layout}
            onRemove={(index) => setCells((current) => clearCell(current, index))}
            onSelect={(index) => setSelected((current) => current === index ? null : index)}
            records={records}
            selected={selected}
            settings={settings}
          />
          <aside aria-label="콜라주 설정" className={cx(styles.settingsPanel, sidePanel !== "settings" && styles.sideHidden)}>
            <FoldSection title="판">
              <div className={styles.sizeRow}>
                {gridSelect("columns", "가로")}
                {gridSelect("rows", "세로")}
              </div>
              {slider("gap", "간격")}
              {slider("padding", "여백")}
              <BackgroundPicker value={settings.background} onChange={(value) => update("background", value)} />
              <ActionButton className={styles.clearBoard} disabled={!placedKeys.size} onClick={() => setDialog({ kind: "clear" })} size="compact">판 비우기</ActionButton>
            </FoldSection>
            <FoldSection title="포스터 아래">
              <SegmentedControl<CollageTitles> ariaLabel="포스터 아래" options={[{ label: "숨기기", value: "none" }, { label: "제목", value: "title" }, { label: "제목+기록", value: "record" }]} value={settings.titles} onChange={(value) => update("titles", value)} />
              {settings.titles === "record" && <Description>라이브러리에 있는 작품만 상태와 내 점수가 나옵니다.</Description>}
            </FoldSection>
            <FoldSection title="제목">
              <TextInput aria-label="제목" maxLength={60} placeholder="예: 올해의 애니" value={settings.heading} onChange={(event) => update("heading", event.target.value)} />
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
        {dialog?.kind === "export" ? <CollageExportDialog cells={visibleCells} onClose={() => setDialog(null)} records={records} settings={settings} />
          : dialog?.kind === "clear" ? (
            <DialogFrame onClose={() => setDialog(null)} size="compact" title="비우기">
              <DestructiveActionConfirm
                confirmLabel="비우기"
                description={`판에 담은 작품 ${placedKeys.size}개를 모두 뺍니다.`}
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
