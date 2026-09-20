import type { AppBootstrap } from "../types/bootstrap";
import { apiFetch } from "./client";

export function getAppBootstrap(signal?: AbortSignal): Promise<AppBootstrap> {
  return apiFetch<AppBootstrap>("/api/bootstrap", { signal, cache: "no-store" });
}
