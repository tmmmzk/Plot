import type { SearchResult } from "./media";

export type MediaListKind = "manual" | "smart";
export type SmartListStaticChoiceField = "status" | "category" | "release_status" | "season";
export type SmartListOptionField = "format" | "source" | "genre" | "studio" | "creator" | "platform";
export type SmartListChoiceField = SmartListStaticChoiceField | SmartListOptionField;
export type SmartListRangeField = "score" | "release_year" | "repeats" | "started_on" | "finished_on" | "added_on" | "duration" | "average_score";
export type SmartListField = SmartListChoiceField | SmartListRangeField;
export type SmartListChoiceCondition = { field: SmartListChoiceField; values: string[] };
export type SmartListRangeCondition = { field: SmartListRangeField; min: number | string | null; max: number | string | null };
export type SmartListCondition = SmartListChoiceCondition | SmartListRangeCondition;
export type SmartListSort = "recent" | "title" | "release" | "finished" | "score" | "added";
export type SmartListRules = { conditions: SmartListCondition[]; sort: SmartListSort };
export type SmartListPreview = { count: number };
export type SmartListOptions = Record<SmartListOptionField, Array<{ value: string; count: number }>>;

/** Library items open their detail screen, so only catalog-only items carry the provider payload. */
export type MediaListItem = Omit<SearchResult, "raw" | "metadata"> & {
  media_id: number;
  entry_id: number | null;
  slug: string;
  raw: SearchResult["raw"] | null;
  metadata: SearchResult["metadata"] | null;
};
export type MediaListSummary = { id: number; title: string; description: string; kind: MediaListKind; cover_url: string; cover_focus_x: number; cover_focus_y: number; has_custom_cover: boolean; item_count: number };
export type MediaList = MediaListSummary & { rules: SmartListRules | null; share_path: string; items: MediaListItem[]; created_at: string; updated_at: string };
export type MediaListWrite = { title: string; description: string; kind?: MediaListKind };
