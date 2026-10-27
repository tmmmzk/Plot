import {
  type CollageCells, type CollageSettings, collageBackgrounds, collageRanges, collageTitleOptions, defaultCollageSettings, emptyCollageCells, headingAlignOptions, trimCells
} from "./collageModel";
import type { BoardWork } from "./workShelfModel";

const draftKey = "plot-collage-draft";
function validSetting(key: keyof CollageSettings, value: unknown) {
  switch (key) {
    case "columns":
    case "rows":
    case "gap":
    case "padding": {
      const range = collageRanges[key === "columns" || key === "rows" ? "grid" : key];
      return typeof value === "number" && Number.isInteger(value)
        && value >= range.min && value <= range.max && (value - range.min) % range.step === 0;
    }
    case "background": return collageBackgrounds.some((background) => background.value === value);
    case "heading": return typeof value === "string" && value.length <= 60;
    case "titles": return collageTitleOptions.some((option) => option === value);
    case "headingAlign": return headingAlignOptions.some((option) => option === value);
  }
}

/** The board in progress, kept for the tab so leaving the screen or reloading it does not lose the work. */
export type CollageDraft = { settings: CollageSettings; cells: CollageCells };

function isBoardWork(value: unknown): value is BoardWork {
  const work = value as BoardWork | null;
  return typeof work?.key === "string" && typeof work.title === "string" && typeof work.posterUrl === "string";
}

/**
 * The tab's saved board, if `owner`'s account saved it: a tab restored from the back/forward cache can miss the
 * sign-out that clears it, so another account's board is never taken. A setting that is missing or no longer allowed,
 * as after a change of the settings, takes its default.
 */
export function loadCollageDraft(owner: number): CollageDraft {
  const fresh = { settings: defaultCollageSettings, cells: emptyCollageCells() };
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(draftKey) ?? "null") as Partial<Record<keyof CollageDraft | "owner", unknown>> | null;
    if (!saved || saved.owner !== owner) return fresh;
    const savedSettings = (saved.settings ?? {}) as Record<string, unknown>;
    const settings = Object.fromEntries(Object.entries(defaultCollageSettings).map(([key, value]) => (
      [key, validSetting(key as keyof CollageSettings, savedSettings[key]) ? savedSettings[key] : value]
    ))) as CollageSettings;
    const savedCells = Array.isArray(saved.cells) && saved.cells.length === fresh.cells.length && saved.cells.every((cell) => cell === null || isBoardWork(cell))
      ? saved.cells as CollageCells
      : fresh.cells;
    // A draft saved before shrinking took works off might still keep some past the grid.
    return { settings, cells: trimCells(savedCells, settings.columns * settings.rows) };
  } catch {
    return fresh;
  }
}

export function saveCollageDraft(owner: number, draft: CollageDraft) {
  try {
    window.sessionStorage.setItem(draftKey, JSON.stringify({ owner, ...draft }));
  } catch {
    // Without storage the board still works; it is only lost on leaving.
  }
}
