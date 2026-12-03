import { type Translate } from "../../i18n";
import { formatLanguage } from "../../lib/format";
import { getGenreLabel, getSeasonLabel, mediaFormatLabels, mediaCategories, sourceLabels, statusLabels, statusOrder } from "../../lib/mediaDefinitions";
import type {
  SmartListChoiceCondition,
  SmartListChoiceField,
  SmartListCondition,
  SmartListDatePeriod,
  SmartListDateRangeField,
  SmartListField,
  SmartListLimit,
  SmartListLimitOrder,
  SmartListPeriodCondition,
  SmartListNumberRangeField,
  SmartListOptionField,
  SmartListRangeCondition,
  SmartListRangeField,
  SmartListRules,
  SmartListSort,
  SmartListStaticChoiceField
} from "../../types/lists";

/**
 * A range being typed in: bounds stay as the input's text, "" when empty. Date fields may instead use a
 * `period` relative to today, with `days` as typed for the day periods.
 */
type SmartListRangeDraft = { field: SmartListRangeField; min: string; max: string; period?: SmartListDatePeriod; days?: string };
export type SmartListConditionDraft = SmartListChoiceCondition | SmartListRangeDraft;
/** A result limit being typed in: the count stays as the input's text, "" when empty. */
export type SmartListLimitDraft = { count: string; by: SmartListLimitOrder };
/** What the rules dialog edits. It only becomes SmartListRules through normalizeSmartListRules. */
export type SmartListRulesDraft = { conditions: SmartListConditionDraft[]; sort: SmartListRules["sort"]; limit: SmartListLimitDraft | null };

type ChoiceDefinition = { kind: "choice"; label: string; options: Array<{ label: string; value: string }> };
/** Choices read from the library through the smart-options endpoint. */
type OptionsDefinition = {
  kind: "options";
  label: string;
  control: "chips" | "tokens";
  optionLabel?: (value: string) => string;
};
type RangeDefinition = {
  kind: "range";
  label: string;
  input: "number" | "date";
  min?: number;
  max?: number;
  step?: number;
  /** A bound with its unit, as a condition's summary shows it. */
  formatValue?: (value: string) => string;
  /** The scale or unit shown after the label, so bounds are typed in the right one. */
  hint?: string;
};

const seasonValues = ["WINTER", "SPRING", "SUMMER", "FALL"];
/** Matches PRESENCE_VALUES in backend/apps/media/smart_lists.py. */
const presenceOptions = (t: Translate) => [{ label: t("lists.rules.presenceYes"), value: "yes" }, { label: t("lists.rules.presenceNo"), value: "no" }];

export const smartListFieldDefinitions = (t: Translate): Record<SmartListStaticChoiceField, ChoiceDefinition>
  & Record<SmartListOptionField, OptionsDefinition>
  & Record<SmartListNumberRangeField, RangeDefinition & { input: "number" }>
  & Record<SmartListDateRangeField, RangeDefinition & { input: "date" }> => ({
  status: { kind: "choice", label: t("detail.metadata.status"), options: statusOrder.map((value) => ({ label: statusLabels(t)[value], value })) },
  score: { kind: "range", label: t("lists.rules.score"), input: "number", min: 0, max: 10, step: 0.1, formatValue: (value) => t("lists.rules.scoreValue", { value }), hint: t("lists.rules.scoreHint") },
  has_score: { kind: "choice", label: t("lists.rules.hasScore"), options: presenceOptions(t) },
  finished_on: { kind: "range", label: t("lists.rules.finishedOn"), input: "date" },
  started_on: { kind: "range", label: t("lists.rules.startedOn"), input: "date" },
  added_on: { kind: "range", label: t("lists.rules.addedOn"), input: "date" },
  repeats: { kind: "range", label: t("lists.rules.repeats"), input: "number", min: 1, max: 10000, step: 1, formatValue: (value) => t("lists.rules.repeatsValue", { value }) },
  progress: { kind: "range", label: t("lists.rules.progress"), input: "number", min: 0, max: 100, step: 1, formatValue: (value) => `${value}%`, hint: t("lists.rules.progressHint") },
  has_notes: { kind: "choice", label: t("lists.rules.notes"), options: presenceOptions(t) },
  category: { kind: "choice", label: t("detail.metadata.category"), options: mediaCategories(t).map(({ label, value }) => ({ label, value })) },
  genre: { kind: "options", label: t("lists.rules.genre"), control: "tokens", optionLabel: (value) => getGenreLabel(t, value) },
  upcoming_release: { kind: "choice", label: t("lists.rules.upcomingRelease"), options: presenceOptions(t) },
  release_status: {
    kind: "choice",
    label: t("lists.rules.releaseStatus"),
    options: [
      { label: t("lists.rules.ongoing"), value: "ongoing" },
      { label: t("lists.rules.finished"), value: "finished" },
      { label: t("lists.rules.upcoming"), value: "upcoming" },
      { label: t("media.releaseStatuses.broadcast.hiatus"), value: "hiatus" },
      { label: t("lists.rules.cancelled"), value: "cancelled" }
    ]
  },
  // AniList films and TMDB movies share MOVIE, so the anime-only "극장판" would hide live-action films.
  format: { kind: "options", label: t("lists.rules.format"), control: "chips", optionLabel: (value) => value === "MOVIE" ? t("lists.rules.movieFormat") : mediaFormatLabels(t)[value] ?? value },
  source: { kind: "options", label: t("detail.metadata.original"), control: "chips", optionLabel: (value) => sourceLabels(t)[value] ?? value },
  language: { kind: "options", label: t("detail.metadata.language"), control: "chips", optionLabel: formatLanguage },
  release_year: { kind: "range", label: t("lists.rules.releaseYear"), input: "number", min: 1, max: 9999, step: 1, formatValue: (value) => t("lists.rules.yearValue", { value }) },
  season: { kind: "choice", label: t("lists.rules.season"), options: seasonValues.map((value) => ({ label: getSeasonLabel(t, value), value })) },
  duration: { kind: "range", label: t("lists.rules.duration"), input: "number", min: 1, max: 10000, step: 1, formatValue: (value) => t("lists.rules.minuteValue", { value }), hint: t("lists.rules.minuteUnit") },
  episode_count: { kind: "range", label: t("lists.rules.episodeCount"), input: "number", min: 1, max: 100000, step: 1, formatValue: (value) => t("lists.rules.episodeValue", { value }), hint: t("lists.rules.episodeUnit") },
  page_count: { kind: "range", label: t("lists.rules.pageCount"), input: "number", min: 1, max: 100000, step: 1, formatValue: (value) => t("lists.rules.pageValue", { value }), hint: t("lists.rules.pageUnit") },
  average_score: { kind: "range", label: t("lists.rules.averageScore"), input: "number", min: 0, max: 10, step: 0.1, formatValue: (value) => t("lists.rules.scoreValue", { value }), hint: t("lists.rules.scoreHint") },
  studio: { kind: "options", label: t("detail.metadata.productionCompanies"), control: "tokens" },
  creator: { kind: "options", label: t("lists.rules.creator"), control: "tokens" },
  publisher: { kind: "options", label: t("lists.rules.publisher"), control: "tokens" },
  platform: { kind: "options", label: t("detail.metadata.platforms"), control: "tokens" }
});

export const smartListFieldGroups = (t: Translate): Array<{ label: string; fields: SmartListField[] }> => [
  { label: t("lists.rules.myRecords"), fields: ["status", "score", "has_score", "finished_on", "started_on", "added_on", "repeats", "progress", "has_notes"] },
  { label: t("detail.metadata.heading"), fields: ["category", "genre", "release_status", "upcoming_release", "format", "source", "language", "release_year", "season", "duration", "episode_count", "page_count", "average_score", "studio", "creator", "publisher", "platform"] }
];

/** Periods a date condition can use instead of fixed dates; "" keeps the fixed dates. */
export const smartListDatePeriodOptions = (t: Translate): Array<{ label: string; value: SmartListDatePeriod | "" }> => [
  { label: t("lists.rules.customPeriod"), value: "" },
  { label: t("lists.rules.thisYear"), value: "this_year" },
  { label: t("lists.rules.lastYear"), value: "last_year" },
  { label: t("lists.rules.thisMonth"), value: "this_month" },
  { label: t("lists.rules.lastMonth"), value: "last_month" },
  { label: t("lists.rules.lastDays"), value: "last_days" },
  { label: t("lists.rules.beforeDays"), value: "before_days" }
];
/** Matches MAX_PERIOD_DAYS in backend/apps/media/smart_lists.py. */
export const MAX_SMART_LIST_PERIOD_DAYS = 36500;

export function isSmartListDayPeriod(period: SmartListDatePeriod | undefined) {
  return period === "last_days" || period === "before_days";
}

/** Matches MAX_SMART_LIST_ITEMS in backend/apps/media/smart_lists.py. */
export const MAX_SMART_LIST_LIMIT = 500;

/** How a result limit picks its works, most wanted first. Title order is left out on purpose. */
export const smartListLimitOrderOptions = (t: Translate): Array<{ label: string; value: SmartListLimitOrder }> => [
  { label: t("lists.rules.scoreDescending"), value: "score" },
  { label: t("lists.rules.recentlyFinished"), value: "finished" },
  { label: t("lists.rules.recentlyAdded"), value: "added" },
  { label: t("lists.rules.recentlyReleased"), value: "release" },
  { label: t("lists.rules.recentlyUpdated"), value: "recent" }
];

export function emptySmartListLimit(): SmartListLimitDraft {
  return { count: "", by: "score" };
}

/** Result order, picked on the list screen. Labels follow the library's sort names and the field labels above. */
export const smartListSortOptions = (t: Translate): Array<{ label: string; value: SmartListSort }> => [
  { label: t("lists.rules.recentlyUpdated"), value: "recent" },
  { label: t("lists.rules.sortTitle"), value: "title" },
  { label: t("lists.rules.sortRelease"), value: "release" },
  { label: t("lists.rules.sortFinished"), value: "finished" },
  { label: t("lists.rules.sortScore"), value: "score" },
  { label: t("lists.rules.sortAdded"), value: "added" }
];

export function smartListValueLabel(t: Translate, field: SmartListChoiceField, value: string) {
  const definition = smartListFieldDefinitions(t)[field];
  if (definition.kind === "choice") return definition.options.find((option) => option.value === value)?.label ?? value;
  return definition.optionLabel?.(value) ?? value;
}

export function emptySmartListCondition(t: Translate, field: SmartListField): SmartListConditionDraft {
  return smartListFieldDefinitions(t)[field].kind !== "range"
    ? { field: field as SmartListChoiceField, values: [] }
    : { field: field as SmartListRangeField, min: "", max: "" };
}

/** Saved rules as the dialog edits them. */
export function smartListRulesDraft(rules: SmartListRules): SmartListRulesDraft {
  return {
    sort: rules.sort,
    conditions: rules.conditions.map((condition): SmartListConditionDraft => {
      if ("values" in condition) return condition;
      if ("period" in condition) return { field: condition.field, min: "", max: "", period: condition.period, days: String(condition.days ?? "") };
      return { field: condition.field, min: String(condition.min ?? ""), max: String(condition.max ?? "") };
    }),
    limit: rules.limit ? { count: String(rules.limit.count), by: rules.limit.by } : null
  };
}

function validBound(t: Translate, field: SmartListRangeField, value: string) {
  if (!value) return true;
  const definition = smartListFieldDefinitions(t)[field];
  if (definition.input === "date") return /^\d{4}-\d{2}-\d{2}$/.test(String(value));
  const number = Number(value);
  return Number.isFinite(number)
    && (definition.min === undefined || number >= definition.min)
    && (definition.max === undefined || number <= definition.max)
    && (definition.step !== 1 || Number.isInteger(number));
}

/** Mirrors the server's range checks so previews never send a rule it would reject. */
export function isSmartListRangeValid(t: Translate, condition: SmartListRangeDraft) {
  const { field, max, min, period } = condition;
  if (period) {
    // An empty day count leaves the period unapplied, like an empty range.
    if (!isSmartListDayPeriod(period) || !condition.days) return true;
    const days = Number(condition.days);
    return Number.isInteger(days) && days >= 1 && days <= MAX_SMART_LIST_PERIOD_DAYS;
  }
  if (!validBound(t, field, min) || !validBound(t, field, max)) return false;
  if (!min || !max) return true;
  return smartListFieldDefinitions(t)[field].input === "date" ? String(min) <= String(max) : Number(min) <= Number(max);
}

/** A condition without any value is not applied yet; it is left out of previews and saves. */
function isConditionFilled(condition: SmartListConditionDraft) {
  if ("values" in condition) return condition.values.length > 0;
  if (condition.period) return !isSmartListDayPeriod(condition.period) || Boolean(condition.days);
  return Boolean(condition.min || condition.max);
}

/** Matches MAX_VALUES in backend/apps/media/smart_lists.py. */
export const MAX_SMART_LIST_VALUES = 50;

/** An empty count leaves the limit unapplied, like an empty condition; anything else must be a whole number in range. */
export function isSmartListLimitValid(limit: SmartListLimitDraft) {
  if (!limit.count) return true;
  const count = Number(limit.count);
  return Number.isInteger(count) && count >= 1 && count <= MAX_SMART_LIST_LIMIT;
}

/** Only too many picks or a filled-in but invalid range or limit block previews and saving. */
export function areSmartListRulesValid(t: Translate, rules: SmartListRulesDraft) {
  return (!rules.limit || isSmartListLimitValid(rules.limit)) && rules.conditions.every((condition) => (
    "values" in condition ? condition.values.length <= MAX_SMART_LIST_VALUES : isSmartListRangeValid(t, condition)
  ));
}

function isDateField(t: Translate, field: SmartListRangeField): field is SmartListDateRangeField {
  return smartListFieldDefinitions(t)[field].input === "date";
}

function normalizeRange(t: Translate, { days, field, max, min, period }: SmartListRangeDraft): SmartListRangeCondition | SmartListPeriodCondition {
  if (period && isDateField(t, field)) return isSmartListDayPeriod(period) ? { field, period, days: Number(days) } : { field, period };
  return isDateField(t, field)
    ? { field, min: min || null, max: max || null }
    : { field, min: min ? Number(min) : null, max: max ? Number(max) : null };
}

/** Convert editor state to the API shape: unfilled conditions drop out, numeric bounds become numbers and empty bounds null. */
export function normalizeSmartListRules(t: Translate, rules: SmartListRulesDraft): SmartListRules {
  const normalized: SmartListRules = {
    sort: rules.sort,
    conditions: rules.conditions.filter(isConditionFilled).map((condition): SmartListCondition => "values" in condition
      ? { field: condition.field, values: condition.values }
      : normalizeRange(t, condition))
  };
  if (rules.limit?.count) normalized.limit = { count: Number(rules.limit.count), by: rules.limit.by };
  return normalized;
}

function formatBound(t: Translate, field: SmartListRangeField, value: number | string) {
  const definition = smartListFieldDefinitions(t)[field];
  if (definition.input === "date") return String(value).replace(/-/g, ".");
  return definition.formatValue?.(String(value)) ?? String(value);
}

function describePeriod(t: Translate, { days, period }: SmartListPeriodCondition) {
  if (period === "last_days") return t("lists.rules.lastDaysSummary", { days: String(days) });
  if (period === "before_days") return t("lists.rules.beforeDaysSummary", { days: String(days) });
  return smartListDatePeriodOptions(t).find((option) => option.value === period)?.label ?? period;
}

export function describeSmartListCondition(t: Translate, condition: SmartListCondition) {
  const definition = smartListFieldDefinitions(t)[condition.field];
  if ("values" in condition) {
    return t("lists.rules.conditionSummary", { label: definition.label, value: condition.values.map((value) => smartListValueLabel(t, condition.field, value)).join(", ") });
  }
  if ("period" in condition) return t("lists.rules.conditionSummary", { label: definition.label, value: describePeriod(t, condition) });
  const { field, max, min } = condition;
  const isDate = smartListFieldDefinitions(t)[field].input === "date";
  if (min !== null && max !== null) {
    return min === max
      ? t("lists.rules.conditionSummary", { label: definition.label, value: formatBound(t, field, min) })
      : t("lists.rules.conditionSummary", {
        label: definition.label,
        // A number range takes its unit once ("7~9점", "7–9 pts"); dates are ranged as they are written.
        value: isDate
          ? t("common.format.dateRange", { start: formatBound(t, field, min), end: formatBound(t, field, max) })
          : formatBound(t, field, t("common.format.numberRange", { min, max }))
      });
  }
  if (min !== null) return t(isDate ? "lists.rules.dateMin" : "lists.rules.numberMin", { label: definition.label, value: formatBound(t, field, min) });
  return t(isDate ? "lists.rules.dateMax" : "lists.rules.numberMax", { label: definition.label, value: formatBound(t, field, max ?? "") });
}

export function describeSmartListLimit(t: Translate, { by, count }: SmartListLimit) {
  const order = smartListLimitOrderOptions(t).find((option) => option.value === by)?.label ?? by;
  return t("lists.rules.limitSummary", { order, count });
}
