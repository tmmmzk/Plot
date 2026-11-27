import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

/**
 * How many times the library changed in this tab: a work added, edited or deleted, or a backup imported. An answer on
 * which works are in the library, such as a provider's work's lookup or a search page, carries the count it was asked
 * under, and stands until the count moves on, whatever reading it again in passing (on reconnecting, offline or
 * failing) does. A failed read cannot tell this apart, since the query library marks every failure as invalidated.
 */
type ChangeLog = { count: number; listeners: Set<() => void> };
const logs = new WeakMap<QueryClient, ChangeLog>();

function changeLog(client: QueryClient) {
  let log = logs.get(client);
  if (!log) {
    log = { count: 0, listeners: new Set() };
    logs.set(client, log);
  }
  return log;
}

export function libraryChangeCount(client: QueryClient) {
  return changeLog(client).count;
}

export function markLibraryChanged(client: QueryClient) {
  const log = changeLog(client);
  log.count += 1;
  log.listeners.forEach((listener) => listener());
}

/** The change count, drawing again when it moves on. */
export function useLibraryChangeCount(client: QueryClient) {
  const log = changeLog(client);
  return useSyncExternalStore((listener) => {
    log.listeners.add(listener);
    return () => log.listeners.delete(listener);
  }, () => log.count);
}
