import { catalog } from "./catalog";
import type { LibraryState, MediaItem, TrackingRecord } from "../types";

const storageKey = "trackit.redesign.library.v1";

const initialState: LibraryState = {
  libraryIds: ["anilist-21827", "anilist-127230", "anilist-120377"],
  records: {
    "anilist-21827": [
      {
        id: "violet-current",
        status: "in_progress",
        progress: 6,
        score: null,
        startedOn: "2026-07-06",
        finishedOn: null,
        notes: "",
        updatedAt: "2026-07-10T10:00:00+09:00"
      },
      {
        id: "violet-complete",
        status: "completed",
        progress: 13,
        score: 9,
        startedOn: "2026-04-07",
        finishedOn: "2026-04-08",
        notes: "",
        updatedAt: "2026-04-08T22:00:00+09:00"
      }
    ],
    "anilist-127230": [
      {
        id: "chainsaw-complete",
        status: "completed",
        progress: 12,
        score: 6,
        startedOn: "2026-11-28",
        finishedOn: "2026-12-01",
        notes: "",
        updatedAt: "2026-12-01T21:00:00+09:00"
      }
    ],
    "anilist-120377": [
      {
        id: "cyberpunk-plan",
        status: "planned",
        progress: 0,
        score: null,
        startedOn: null,
        finishedOn: null,
        notes: "",
        updatedAt: "2026-07-08T18:00:00+09:00"
      }
    ]
  }
};

export interface LibraryRepository {
  getCatalog(): MediaItem[];
  load(): LibraryState;
  save(state: LibraryState): void;
  reset(): LibraryState;
}

function cloneInitialState(): LibraryState {
  return JSON.parse(JSON.stringify(initialState)) as LibraryState;
}

export const mockLibraryRepository: LibraryRepository = {
  getCatalog: () => catalog,
  load: () => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as LibraryState) : cloneInitialState();
    } catch {
      return cloneInitialState();
    }
  },
  save: (state) => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // The mock remains usable in memory when storage is unavailable.
    }
  },
  reset: () => {
    const state = cloneInitialState();
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // The mock remains usable in memory when storage is unavailable.
    }
    return state;
  }
};

export function createPlannedRecord(mediaId: string): TrackingRecord {
  return {
    id: `${mediaId}-${Date.now()}`,
    status: "planned",
    progress: 0,
    score: null,
    startedOn: null,
    finishedOn: null,
    notes: "",
    updatedAt: new Date().toISOString()
  };
}
