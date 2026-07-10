import { useMemo, useState } from "react";

import { createPlannedRecord, mockLibraryRepository } from "../data/libraryRepository";
import type { LibraryState, TrackingRecord } from "../types";

export function useLibrary() {
  const catalog = useMemo(() => mockLibraryRepository.getCatalog(), []);
  const [state, setState] = useState<LibraryState>(() => mockLibraryRepository.load());

  const commit = (update: (current: LibraryState) => LibraryState) => {
    setState((current) => {
      const next = update(current);
      mockLibraryRepository.save(next);
      return next;
    });
  };

  const library = useMemo(() => catalog.filter((item) => state.libraryIds.includes(item.id)), [catalog, state.libraryIds]);

  const addToLibrary = (mediaId: string) => {
    commit((current) => {
      if (current.libraryIds.includes(mediaId)) {
        return current;
      }
      return {
        libraryIds: [...current.libraryIds, mediaId],
        records: { ...current.records, [mediaId]: [createPlannedRecord(mediaId)] }
      };
    });
  };

  const updateRecord = (mediaId: string, record: TrackingRecord) => {
    commit((current) => ({
      ...current,
      records: {
        ...current.records,
        [mediaId]: (current.records[mediaId] ?? []).map((item) => (item.id === record.id ? record : item))
      }
    }));
  };

  const deleteRecord = (mediaId: string, recordId: string) => {
    commit((current) => {
      const remaining = (current.records[mediaId] ?? []).filter((record) => record.id !== recordId);
      const records = { ...current.records };
      if (remaining.length) {
        records[mediaId] = remaining;
      } else {
        delete records[mediaId];
      }
      return {
        libraryIds: remaining.length ? current.libraryIds : current.libraryIds.filter((id) => id !== mediaId),
        records
      };
    });
  };

  const resetLibrary = () => setState(mockLibraryRepository.reset());

  return {
    catalog,
    library,
    state,
    addToLibrary,
    updateRecord,
    deleteRecord,
    resetLibrary
  };
}
