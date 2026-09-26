import type { ArtworkFocus } from "../../lib/artwork";
import type { MediaList } from "../../types/lists";

export type ListCoverUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File; focus: ArtworkFocus }
  | { kind: "focus"; focus: ArtworkFocus };

export type ListMetadataField = "title" | "description" | "cover";

const fieldLabels: Record<ListMetadataField, string> = { title: "제목", description: "설명", cover: "표지" };

/**
 * Fields that closing the dialog would lose. A new list compares against empty fields, so an
 * untouched form or a kind change alone loses nothing. `saved` is the last saved value, which
 * after a partial save is the list with its details already stored.
 */
export function unsavedListMetadataFields(
  saved: Pick<MediaList, "title" | "description"> | undefined,
  /** `pendingCover`: a cover picked or moved in the focus stage but not applied yet. */
  draft: { title: string; description: string; cover: ListCoverUpdate; pendingCover: boolean }
): ListMetadataField[] {
  const fields: ListMetadataField[] = [];
  if (draft.title.trim() !== (saved?.title ?? "").trim()) fields.push("title");
  if (draft.description.trim() !== (saved?.description ?? "").trim()) fields.push("description");
  if (draft.cover.kind !== "keep" || draft.pendingCover) fields.push("cover");
  return fields;
}

export function listMetadataFieldNames(fields: ListMetadataField[]) {
  return fields.map((field) => fieldLabels[field]).join("·");
}

export function describeUnsavedListMetadata(fields: ListMetadataField[], creating: boolean) {
  if (creating) return "작성한 리스트 정보는 저장되지 않습니다.";
  return `${listMetadataFieldNames(fields)} 변경은 저장되지 않습니다.`;
}
