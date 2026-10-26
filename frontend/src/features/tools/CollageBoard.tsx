import { faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

import { IconButton } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { type CollageLayout, textColorOn } from "./collageImage";
import type { BoardWork, CollageSettings } from "./collageModel";
import styles from "./tools.module.css";

const cellDragId = (index: number) => `cell:${index}`;
const cellDropId = (index: number) => `cell-drop:${index}`;

/**
 * The whole board, scaled down to fit its area and never enlarged, as collage makers such as Topsters show it. It is
 * laid out in board units, so it looks the same as the image at any scale.
 */
export function CollageBoard({ cells, layout, onRemove, onSelect, selected, settings }: {
  cells: Array<BoardWork | null>;
  layout: CollageLayout;
  onRemove: (index: number) => void;
  onSelect: (index: number) => void;
  selected: number | null;
  settings: CollageSettings;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = areaRef.current;
    if (!element) return;
    // Measured now so the first paint already fits; the observer follows later resizes.
    const { width, height } = element.getBoundingClientRect();
    setArea({ width, height });
    const observer = new ResizeObserver(([entry]) => setArea({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = area.width && area.height ? Math.min(1, area.width / layout.width, area.height / layout.height) : 0;

  const heading = settings.heading.trim();
  const boardStyle = {
    "--poster-radius": `${settings.posterRadius}px`,
    "--board-scale": scale || 1,
    width: layout.width,
    height: layout.height,
    padding: settings.padding,
    borderRadius: settings.backgroundRadius,
    background: settings.background,
    color: textColorOn(settings.background),
    transform: `scale(${scale})`
  } as CSSProperties;
  const headingStyle: CSSProperties = {
    width: layout.gridWidth,
    height: layout.headingLineHeight,
    marginBottom: layout.headingGap,
    fontSize: settings.headingSize,
    lineHeight: `${layout.headingLineHeight}px`,
    textAlign: settings.headingAlign
  };

  return (
    <div className={styles.boardArea} ref={areaRef}>
      <div style={{ width: layout.width * scale, height: layout.height * scale }}>
        <div className={styles.board} data-testid="collage-board" style={boardStyle}>
          {heading && <p className={styles.boardHeading} style={headingStyle}>{heading}</p>}
          <div className={styles.boardGrid} style={{ gridTemplateColumns: `repeat(${settings.columns}, ${layout.cellWidth}px)`, gap: settings.gap }}>
            {cells.map((work, index) => <CollageCell
              index={index}
              key={index}
              layout={layout}
              onRemove={() => onRemove(index)}
              onSelect={() => onSelect(index)}
              selected={selected === index}
              showTitle={settings.titles === "below"}
              work={work}
            />)}
          </div>
        </div>
      </div>
    </div>
  );
}

function CollageCell({ index, layout, onRemove, onSelect, selected, showTitle, work }: {
  index: number; layout: CollageLayout; onRemove: () => void; onSelect: () => void; selected: boolean; showTitle: boolean; work: BoardWork | null;
}) {
  const { attributes, isDragging, listeners, setNodeRef: setDragRef } = useDraggable({ id: cellDragId(index), data: { index, work }, disabled: !work });
  const { isOver, setNodeRef: setDropRef } = useDroppable({ id: cellDropId(index), data: { index } });
  const posterStyle = { height: layout.cellHeight };
  return (
    <div className={cx(styles.cell, isOver && styles.cellOver, isDragging && styles.cellDragging)} ref={setDropRef}>
      {work ? <>
        <div {...attributes} {...listeners} aria-label={`${work.title} 옮기기`} className={styles.cellPoster} ref={setDragRef} style={{ ...posterStyle, fontSize: layout.titleSize }} title={work.title}>
          <CellPoster key={work.key} work={work} />
        </div>
        <IconButton className={styles.cellRemove} label={`${work.title} 빼기`} onClick={onRemove}><FontAwesomeIcon icon={faXmark} /></IconButton>
      </> : (
        <button
          aria-label={`${index + 1}번째 칸 고르기`}
          aria-pressed={selected}
          className={styles.cellEmpty}
          onClick={onSelect}
          style={posterStyle}
          type="button"
        ><FontAwesomeIcon icon={faPlus} /></button>
      )}
      {showTitle && <span className={styles.cellTitle} style={{ marginTop: layout.titleGap, fontSize: layout.titleSize, lineHeight: `${layout.titleLineHeight}px`, height: layout.titleLineHeight * 2 }}>{work?.title}</span>}
    </div>
  );
}

/** A poster that fails to load shows its title, and the image draws that cell the same way. */
export function CellPoster({ work }: { work: BoardWork }) {
  const [failed, setFailed] = useState(false);
  return work.posterUrl && !failed ? <img alt="" draggable={false} onError={() => setFailed(true)} src={work.posterUrl} /> : <span>{work.title}</span>;
}
