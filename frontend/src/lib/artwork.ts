import { t } from "../i18n";
export const artworkConfig = {
  poster: { aspect: 2 / 3, height: 2400, label: "common.artwork.poster", width: 1600 },
  backdrop: { aspect: 5 / 2, height: 1000, label: "common.artwork.backdrop", width: 2500 },
  homeBackground: { aspect: 2 / 1, height: 800, label: "common.artwork.homeBackground", width: 1600 },
  listCover: { aspect: 2 / 1, height: 800, label: "common.artwork.listCover", width: 1600 }
} as const;

export type ArtworkFocus = { x: number; y: number };

export const defaultArtworkFocus: ArtworkFocus = { x: 0.5, y: 0.5 };
/** What a save does to one of a work's images: keep it, remove it, replace it with a file or move the backdrop. */
export type ArtworkUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File; focus?: ArtworkFocus }
  | { kind: "focus"; focus: ArtworkFocus };

export function artworkFocusCoordinate(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 0.5;
}

const acceptedImageTypes = ["image/png", "image/jpeg", "image/webp"];
const maximumFileSize = 15 * 1024 * 1024;

export function artworkSelectionError(file: File): string {
  if (!acceptedImageTypes.includes(file.type)) return t("common.artwork.invalidType");
  if (file.size > maximumFileSize) return t("common.artwork.tooLarge");
  if (!file.size) return t("common.artwork.emptyFile");
  return "";
}
