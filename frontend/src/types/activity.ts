import type { components } from "./catalog.generated";
import type { ProgressUnit } from "./media";

type Schemas = components["schemas"];

export type StatsActivity = { start_date: string; end_date: string; total_count: number; active_days: number; max_count: number; days: Array<{ date: string; count: number }> };
export type TimelineItem = Omit<Schemas["TimelineItemOut"], "progress_unit"> & { progress_unit: ProgressUnit };
export type TimelineRecord = Schemas["TimelineRecordOut"];
export type Timeline = { items: TimelineItem[]; records: TimelineRecord[] };
