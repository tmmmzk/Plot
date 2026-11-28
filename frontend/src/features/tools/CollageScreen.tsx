import { useT } from "../../i18n";
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, type DragEndEvent, type DragStartEvent, useSensor, useSensors } from "@dnd-kit/core";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Description, FormField, FormFieldGroup, PageHeading, PageScreen, SegmentedControl, Select, Slider, TextInput } from "../../components/ui";
import { cx } from "../../lib/cx";
import { fillFromShelf, type ShelfGroupFilter, type ShelfSort } from "../../api/library";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { BackgroundPicker } from "./BackgroundPicker";
import { CellPoster, CollageBoard } from "./CollageBoard";
import { CollageExportDialog } from "./CollageExportDialog";
import { loadCollageDraft, saveCollageDraft } from "./collageDraft";
import { collageLayout } from "./collageLayout";
import {
  type CollageCells, type CollageSettings, type CollageTitles, type HeadingAlign,
  cellRecords, clearCell, collageRanges, emptyCollageCells, fillCells, placeWork, removeWork, swapCells, trimCells
} from "./collageModel";
import { WorkShelf } from "./WorkShelf";
import { type BoardWork, boardWorkFromLibrary } from "./workShelfModel";
import styles from "./collage.module.css";

type CollageDialog = { kind: "export" } | { kind: "clear" } | null;
type SidePanel = "works" | "settings";
type DragData = { work: BoardWork | null; index?: number };
type RangeKey = Exclude<keyof typeof collageRanges, "grid">;

const gridSizes = Array.from({ length: collageRanges.grid.max - collageRanges.grid.min + 1 }, (_, index) => collageRanges.grid.min + index);

export function CollageScreen({ library, locale, userId }: { library: LibraryRecord[]; locale: UserPreferences["locale"]; userId: number }) {
  const t = useT();
  const { showToast } = useToast();
  const [draft] = useState(() => loadCollageDraft(userId));
  const [settings, setSettings] = useState<CollageSettings>(draft.settings);
  const [cells, setCells] = useState<CollageCells>(draft.cells);
  const [dialog, setDialog] = useState<CollageDialog>(null);
  const [sidePanel, setSidePanel] = useState<SidePanel>("works");
  const [dragging, setDragging] = useState<BoardWork | null>(null);
  useEffect(() => saveCollageDraft(userId, { settings, cells }), [cells, settings, userId]);
  const visible = settings.columns * settings.rows;
  // Counts the board's changes, so a fill answered after the board changed is dropped rather than put over it.
  const boardVersion = useRef(0);
  useEffect(() => {
    boardVersion.current += 1;
  }, [cells, visible]);
  // A fill answered after the screen closed has no board to go on.
  useEffect(() => () => {
    boardVersion.current += 1;
  }, []);
  const [filling, setFilling] = useState(false);
  const visibleCells = useMemo(() => cells.slice(0, visible), [cells, visible]);
  const placedKeys = useMemo(() => new Set(cells.flatMap((cell) => cell ? [cell.key] : [])), [cells]);
  const layout = collageLayout(settings);
  const records = useMemo(() => cellRecords(t, library), [t, library]);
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

  // A work on the board comes off it; any other goes into the first empty cell.
  const toggle = (work: BoardWork) => {
    if (placedKeys.has(work.key)) {
      setCells((current) => removeWork(current, work.key));
      return;
    }
    const target = cells.findIndex((cell, index) => index < visible && !cell);
    if (target < 0) {
      showToast(t("tools.collage.noSpaceHint"), "error");
      return;
    }
    setCells((current) => placeWork(current, target, work));
  };
  // A group fills the empty cells in view in its order, skipping works already there; `total` is how many it had for
  // them in all.
  const fill = (works: BoardWork[], total?: number) => {
    const { cells: next, added, leftOver } = fillCells(cells, visible, works);
    const missed = total === undefined ? leftOver : total - added;
    setCells(next);
    if (!added) showToast(missed ? t("tools.collage.noSpace") : t("tools.collage.nothingNew"), "error");
    else showToast(missed ? t("tools.collage.partiallyFilled", { total: added + missed, added: added }) : t("tools.collage.filled", { added: added }));
  };
  // A library group may not have read all its works, so the server picks them: those not on the board, as many as
  // there are empty cells. One fill goes at a time.
  const fillGroup = async (group: ShelfGroupFilter, sort: ShelfSort, query: string) => {
    const version = boardVersion.current;
    setFilling(true);
    try {
      const empty = visibleCells.filter((cell) => !cell).length;
      const answer = await fillFromShelf(group, sort, query, locale, [...placedKeys], empty);
      if (boardVersion.current === version) fill(answer.items.map((row) => boardWorkFromLibrary(row.item)), answer.total);
    } catch (error) {
      // A failure on a board that has since changed or closed is not news to the screen shown now.
      if (boardVersion.current === version) showToast((error instanceof Error && error.message) || t("tools.collage.fillFailed"), "error");
    } finally {
      setFilling(false);
    }
  };
  const handleDragStart = ({ active }: DragStartEvent) => setDragging((active.data.current as DragData | undefined)?.work ?? null);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const from = active.data.current as DragData | undefined;
    if (!from?.work || !over) return;
    const { index, work } = from;
    const to = (over.data.current as { index?: number } | undefined)?.index;
    if (to === undefined || to === index) return;
    setCells((current) => index !== undefined ? swapCells(current, index, to) : placeWork(current, to, work));
  };

  return (
    <PageScreen className={styles.collageScreen}>
      <PageHeading
        actions={<ActionButton disabled={!placedKeys.size} onClick={() => setDialog({ kind: "export" })} variant="primary">{t("tools.collage.export")}</ActionButton>}
        title={t("app.titles.collage")}
      />
      <DndContext sensors={sensors} onDragCancel={() => setDragging(null)} onDragEnd={handleDragEnd} onDragStart={handleDragStart}>
        <div className={styles.workspace}>
          <SegmentedControl<SidePanel>
            ariaLabel={t("tools.collage.sidePanel")}
            className={styles.sideTabs}
            options={[{ label: t("tools.collage.works"), value: "works" }, { label: t("app.nav.settings"), value: "settings" }]}
            value={sidePanel}
            onChange={setSidePanel}
          />
          <WorkShelf
            className={cx(styles.shelfPanel, sidePanel !== "works" && styles.sideHidden)}
            filling={filling}
            locale={locale}
            onFillGroup={(group, sort, query) => void fillGroup(group, sort, query)}
            onFillWorks={(works) => fill(works)}
            onToggle={toggle}
            placedKeys={placedKeys}
          />
          <CollageBoard
            cells={visibleCells}
            layout={layout}
            onRemove={(index) => setCells((current) => clearCell(current, index))}
            records={records}
            settings={settings}
          />
          <aside aria-label={t("tools.collage.settingsTitle")} className={cx(styles.settingsPanel, sidePanel !== "settings" && styles.sideHidden)}>
            <SettingsGroup title={t("tools.collage.board")}>
              <div className={styles.sizeRow}>
                {gridSelect("columns", t("tools.collage.columns"))}
                {gridSelect("rows", t("tools.collage.rows"))}
              </div>
              {slider("gap", t("tools.collage.gap"))}
              {slider("padding", t("tools.collage.padding"))}
              <BackgroundPicker value={settings.background} onChange={(value) => update("background", value)} />
              <ActionButton className={styles.clearBoard} disabled={!placedKeys.size} onClick={() => setDialog({ kind: "clear" })} size="compact">{t("tools.collage.clear")}</ActionButton>
            </SettingsGroup>
            <SettingsGroup title={t("tools.collage.belowPoster")}>
              <SegmentedControl<CollageTitles> ariaLabel={t("tools.collage.belowPoster")} options={[{ label: t("common.passwordField.hide"), value: "none" }, { label: t("tools.collage.heading"), value: "title" }, { label: t("tools.collage.titleAndRecord"), value: "record" }]} value={settings.titles} onChange={(value) => update("titles", value)} />
              {settings.titles === "record" && <Description>{t("tools.collage.recordHint")}</Description>}
            </SettingsGroup>
            <SettingsGroup title={t("tools.collage.heading")}>
              <TextInput aria-label={t("tools.collage.heading")} maxLength={60} placeholder={t("tools.collage.headingPlaceholder")} value={settings.heading} onChange={(event) => update("heading", event.target.value)} />
              <FormFieldGroup label={t("tools.collage.sort")}>
                <SegmentedControl<HeadingAlign> ariaLabel={t("tools.collage.headingAlign")} options={[{ label: t("tools.collage.left"), value: "left" }, { label: t("tools.collage.center"), value: "center" }, { label: t("tools.collage.right"), value: "right" }]} value={settings.headingAlign} onChange={(value) => update("headingAlign", value)} />
              </FormFieldGroup>
            </SettingsGroup>
          </aside>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging && <div className={styles.dragPoster}><CellPoster work={dragging} /></div>}
        </DragOverlay>
      </DndContext>
      <DialogPresence>
        {dialog?.kind === "export" ? <CollageExportDialog cells={visibleCells} onClose={() => setDialog(null)} records={records} settings={settings} />
          : dialog?.kind === "clear" ? (
            <DialogFrame onClose={() => setDialog(null)} size="compact" title={t("tools.collage.empty")}>
              <DestructiveActionConfirm
                confirmLabel={t("tools.collage.empty")}
                description={t("tools.collage.emptyDescription", { count: placedKeys.size })}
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

function SettingsGroup({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className={styles.settingsGroup}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
