import type { components } from "./catalog.generated";

type Schemas = components["schemas"];

export type StatsActivity = Schemas["StatsActivityOut"];
export type StatsSummary = Schemas["StatsSummaryOut"];
export type StatsRanking = Schemas["StatsRankingOut"];
export type StatsReplay = Schemas["StatsReplayOut"];
export type TimelineItem = Schemas["TimelineItemOut"];
export type TimelineRecord = Schemas["TimelineRecordOut"];
export type TimelineMonthSummary = Schemas["TimelineMonthOut"];
export type Timeline = Schemas["TimelineOut"];
