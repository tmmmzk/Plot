import type { components } from "./catalog.generated";

type Schemas = components["schemas"];

export type StatsActivity = { start_date: string; end_date: string; total_count: number; active_days: number; max_count: number; days: Array<{ date: string; count: number }> };
export type TimelineItem = Schemas["TimelineItemOut"];
export type TimelineRecord = Schemas["TimelineRecordOut"];
export type Timeline = { items: TimelineItem[]; records: TimelineRecord[] };
