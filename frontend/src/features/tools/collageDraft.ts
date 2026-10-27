import {
  type BoardWork, type CollageCells, type CollageSettings, collageTitleOptions, defaultCollageSettings, emptyCollageCells, headingAlignOptions
} from "./collageModel";

const draftKey = "plot-collage-draft";
const choices: Partial<Record<keyof CollageSettings, readonly string[]>> = { titles: collageTitleOptions, headingAlign: headingAlignOptions };

function validSetting(key: keyof CollageSettings, value: unknown) {
  if (typeof value !== typeof defaultCollageSettings[key]) return false;
  return !choices[key] || choices[key].includes(value as string);
}

/** The board in progress, kept for the tab so leaving the screen or reloading it does not lose the work. */
export type CollageDraft = { settings: CollageSettings; cells: CollageCells };

function isBoardWork(value: unknown): value is BoardWork {
  const work = value as BoardWork | null;
  return typeof work?.key === "string" && typeof work.title === "string" && typeof work.posterUrl === "string";
}

/** The tab's saved board; a setting that is missing or no longer allowed, as after a change of the settings, takes its default. */
export function loadCollageDraft(): CollageDraft {
  const fresh = { settings: defaultCollageSettings, cells: emptyCollageCells() };
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(draftKey) ?? "null") as Partial<Record<keyof CollageDraft, unknown>> | null;
    if (!saved) return fresh;
    const savedSettings = (saved.settings ?? {}) as Record<string, unknown>;
    const settings = Object.fromEntries(Object.entries(defaultCollageSettings).map(([key, value]) => (
      [key, validSetting(key as keyof CollageSettings, savedSettings[key]) ? savedSettings[key] : value]
    ))) as CollageSettings;
    const cells = Array.isArray(saved.cells) && saved.cells.length === fresh.cells.length && saved.cells.every((cell) => cell === null || isBoardWork(cell))
      ? saved.cells as CollageCells
      : fresh.cells;
    return { settings, cells };
  } catch {
    return fresh;
  }
}

export function saveCollageDraft(draft: CollageDraft) {
  try {
    window.sessionStorage.setItem(draftKey, JSON.stringify(draft));
  } catch {
    // Without storage the board still works; it is only lost on leaving.
  }
}
