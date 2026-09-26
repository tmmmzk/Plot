import { useState } from "react";

export type LeavingEntry<T> = { item: T; index: number; leaving: boolean; added: boolean };

/**
 * Keeps removed items rendered at their last position, marked as leaving, until `finish` is
 * called for them (usually from the exit animation's end). `added` marks items that arrived after
 * the first render so only they animate in; it stays set once the entrance is over, because the
 * entries are rebuilt on every change to `items` and a flag that flipped back would cut a running
 * entrance short. `items` must keep its identity between renders unless it actually changes.
 */
export function useLeavingItems<T>(items: T[], keyOf: (item: T) => string | number) {
  const [state, setState] = useState(() => ({
    source: items,
    entries: items.map((item, index): LeavingEntry<T> => ({ item, index, leaving: false, added: false }))
  }));
  let { entries } = state;
  if (state.source !== items) {
    const previous = new Map(state.entries.map((entry) => [keyOf(entry.item), entry]));
    const active = new Set(items.map(keyOf));
    entries = items.map((item, index) => {
      const before = previous.get(keyOf(item));
      return { item, index, leaving: false, added: !before || before.leaving || before.added };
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
