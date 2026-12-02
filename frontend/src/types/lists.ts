import type { SearchResult } from "./media";
import type { LibraryClassification } from "./library";

export type MediaListKind = "manual" | "smart";
export type SmartListStaticChoiceField = "status" | "has_score" | "has_notes" | "category" | "release_status" | "upcoming_release" | "season";
export type SmartListOptionField = "format" | "source" | "language" | "genre" | "studio" | "creator" | "publisher" | "platform";
export type SmartListChoiceField = SmartListStaticChoiceField | SmartListOptionField;
export type SmartListNumberRangeField = "score" | "release_year" | "repeats" | "progress" | "duration" | "episode_count" | "page_count" | "average_score";
export type SmartListDateRangeField = "started_on" | "finished_on" | "added_on";
export type SmartListRangeField = SmartListNumberRangeField | SmartListDateRangeField;
export type SmartListField = SmartListChoiceField | SmartListRangeField;
export type SmartListChoiceCondition = { field: SmartListChoiceField; values: string[] };
/** Saved bounds: numbers for numeric fields, YYYY-MM-DD for dates, null when open. */
export type SmartListRangeCondition =
  | { field: SmartListNumberRangeField; min: number | null; max: number | null }
  | { field: SmartListDateRangeField; min: string | null; max: string | null };
/** Relative to today; see DATE_PERIODS in backend/apps/media/smart_lists.py. `days` goes with the day periods only. */
export type SmartListDatePeriod = "this_year" | "last_year" | "this_month" | "last_month" | "last_days" | "before_days";
export type SmartListPeriodCondition = { field: SmartListDateRangeField; period: SmartListDatePeriod; days?: number };
export type SmartListCondition = SmartListChoiceCondition | SmartListRangeCondition | SmartListPeriodCondition;
export type SmartListSort = "recent" | "title" | "release" | "finished" | "score" | "added";
/** Orders a result limit picks its works by; see LIMIT_ORDERS in backend/apps/media/smart_lists.py. */
export type SmartListLimitOrder = "score" | "finished" | "added" | "release" | "recent";
export type SmartListLimit = { count: number; by: SmartListLimitOrder };
/** `limit` is left out when the list holds every match. */
export type SmartListRules = { conditions: SmartListCondition[]; sort: SmartListSort; limit?: SmartListLimit };
/** Parts of the rules to change; `limit: null` removes the limit. */
export type SmartListRulesPatch = Partial<Pick<SmartListRules, "conditions" | "sort">> & { limit?: SmartListLimit | null };
/** `total` counts matches before the limit and the list cap. */
export type SmartListPreview = { count: number; total: number };
export type SmartListOptions = Record<SmartListOptionField, Array<{ value: string; count: number }>>;

/** Library items open their detail screen, so only catalog-only items carry a card preview. */
export type MediaListItem = Omit<SearchResult, "preview" | "classification" | "context_category"> & {
  classification: LibraryClassification;
  id: number;
  slug: string;
  preview: SearchResult["preview"] | null;
};
export type MediaListSummary = { id: number; title: string; description: string; kind: MediaListKind; cover_url: string; cover_focus_x: number; cover_focus_y: number; has_custom_cover: boolean; item_count: number };
export type MediaList = MediaListSummary & { rules: SmartListRules | null; share_path: string; items: MediaListItem[]; created_at: string; updated_at: string };
export type MediaListWrite = { title: string; description: string; kind?: MediaListKind };
/** What a list save does to its cover: keep it, remove it, replace it with a file or move its focus. */
export type ListCoverUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File; focus: { x: number; y: number } }
  | { kind: "focus"; focus: { x: number; y: number } };
