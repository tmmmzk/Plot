import type { Translate } from "../../i18n";
import type { ListCoverUpdate, MediaList } from "../../types/lists";

type ListMetadataField = "title" | "description" | "cover";

const fieldLabels = (t: Translate): Record<ListMetadataField, string> => ({ title: t("lists.metadata.title"), description: t("lists.metadata.description"), cover: t("lists.metadata.cover") });

/**
 * Fields that closing the dialog would lose. A new list compares against empty fields, so an
 * untouched form or a kind change alone loses nothing.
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

export function listMetadataFieldNames(t: Translate, fields: ListMetadataField[]) {
  return fields.map((field) => fieldLabels(t)[field]).join(t("common.format.wordSeparator"));
}

export function describeUnsavedListMetadata(t: Translate, fields: ListMetadataField[], creating: boolean) {
  if (creating) return t("lists.metadata.unsavedNew");
  return t("lists.metadata.unsaved", { fields: listMetadataFieldNames(t, fields) });
}
