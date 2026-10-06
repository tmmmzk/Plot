import type { CatalogPreview } from "../types/media";

/** The line under a result's title: a film or series' original title, a game's platforms, a book's creators. */
export function getMediaByline(work: { title: string; original_title?: string | null; preview?: CatalogPreview | null }): string {
  const original = work.original_title?.trim();
  if (original && original !== work.title.trim()) return original;
  const platforms = work.preview?.platforms ?? [];
  return (platforms.length ? platforms : work.preview?.creators ?? []).join(", ");
}
