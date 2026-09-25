import { useState } from "react";

export type LeavingEntry<T> = { item: T; index: number; leaving: boolean; entering: boolean };

/**
 * Keeps removed items rendered at their last position, marked as leaving, until `finish` is
 * called for them (usually from the exit animation's end). Items added after the first render
 * are marked as entering so only they animate in. `items` must keep its identity between renders
 * unless it actually changes.
 */
export function useLeavingItems<T>(items: T[], keyOf: (item: T) => string | number) {
  const [state, setState] = useState(() => ({
    source: items,
    entries: items.map((item, index): LeavingEntry<T> => ({ item, index, leaving: false, entering: false }))
  }));
  let { entries } = state;
  if (state.source !== items) {
    const previous = new Map(state.entries.map((entry) => [keyOf(entry.item), entry]));
    const active = new Set(items.map(keyOf));
    entries = items.map((item, index) => {
      const before = previous.get(keyOf(item));
      // Keep an existing flag so a running entrance is not cut off by an unrelated update.
      return { item, index, leaving: false, entering: !before || before.leaving || before.entering };
    });
    state.entries.forEach((entry, position) => {
      if (!active.has(keyOf(entry.item))) entries.splice(Math.min(position, entries.length), 0, { ...entry, leaving: true });
    });
    setState({ source: items, entries });
  }
  const finish = (key: string | number) => setState((current) => ({
    ...current,
    entries: current.entries.filter((entry) => !entry.leaving || keyOf(entry.item) !== key)
  }));
  return [entries, finish] as const;
}
