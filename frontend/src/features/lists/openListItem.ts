import type { MediaListItem } from "../../types/lists";
import type { SearchResult } from "../../types/media";

export type ListItemOpeners = {
  onOpenCatalog: (result: SearchResult) => void;
  // A library work's detail screen, which finds the work by its category and slug.
  onOpenWork: (work: Pick<MediaListItem, "classification" | "slug">) => void;
};

/** The server previews only works outside the library, so a work without a preview opens its detail screen. */
export function openListItem({ preview, classification, ...item }: MediaListItem, { onOpenCatalog, onOpenWork }: ListItemOpeners) {
  if (preview) onOpenCatalog({ ...item, preview, classification: { automatic: classification.automatic } });
  else onOpenWork({ ...item, classification });
}
