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
  unit?: string;
  /** The scale or unit shown after the label, so bounds are typed in the right one. */
  hint?: string;
};

const seasonValues = ["WINTER", "SPRING", "SUMMER", "FALL"];
/** Matches PRESENCE_VALUES in backend/apps/media/smart_lists.py. */
const presenceOptions = [{ label: "있음", value: "yes" }, { label: "없음", value: "no" }];

export const smartListFieldDefinitions = (t: Translate): Record<SmartListStaticChoiceField, ChoiceDefinition>
  & Record<SmartListOptionField, OptionsDefinition>
  & Record<SmartListNumberRangeField, RangeDefinition & { input: "number" }>
  & Record<SmartListDateRangeField, RangeDefinition & { input: "date" }> => ({
  status: { kind: "choice", label: "상태", options: statusOrder.map((value) => ({ label: statusLabels(t)[value], value })) },
  score: { kind: "range", label: "내 점수", input: "number", min: 0, max: 10, step: 0.1, unit: "점", hint: "0–10점" },
  has_score: { kind: "choice", label: "점수 기록", options: presenceOptions },
  finished_on: { kind: "range", label: "종료 날짜", input: "date" },
  started_on: { kind: "range", label: "시작 날짜", input: "date" },
  added_on: { kind: "range", label: "추가한 날짜", input: "date" },
  repeats: { kind: "range", label: "회차", input: "number", min: 1, max: 10000, step: 1, unit: "회" },
  progress: { kind: "range", label: "진행률", input: "number", min: 0, max: 100, step: 1, unit: "%", hint: "0–100%" },
  has_notes: { kind: "choice", label: "메모", options: presenceOptions },
  category: { kind: "choice", label: "카테고리", options: mediaCategories(t).map(({ label, value }) => ({ label, value })) },
  genre: { kind: "options", label: "장르", control: "tokens", optionLabel: (value) => getGenreLabel(t, value) },
  upcoming_release: { kind: "choice", label: "다가오는 공개 일정", options: presenceOptions },
  release_status: {
    kind: "choice",
    label: "방영·연재 상태",
    options: [
      { label: "방영·연재 중", value: "ongoing" },
      { label: "완결·공개", value: "finished" },
      { label: "공개 예정", value: "upcoming" },
      { label: "휴재", value: "hiatus" },
      { label: "취소", value: "cancelled" }
    ]
  },
  // AniList films and TMDB movies share MOVIE, so the anime-only "극장판" would hide live-action films.
  format: { kind: "options", label: "포맷", control: "chips", optionLabel: (value) => value === "MOVIE" ? "영화·극장판" : mediaFormatLabels(t)[value] ?? value },
  source: { kind: "options", label: "원작", control: "chips", optionLabel: (value) => sourceLabels(t)[value] ?? value },
  language: { kind: "options", label: "언어", control: "chips", optionLabel: formatLanguage },
  release_year: { kind: "range", label: "출시 연도", input: "number", min: 1, max: 9999, step: 1, unit: "년" },
  season: { kind: "choice", label: "방영 분기", options: seasonValues.map((value) => ({ label: getSeasonLabel(t, value), value })) },
  duration: { kind: "range", label: "편당 러닝타임", input: "number", min: 1, max: 10000, step: 1, unit: "분", hint: "분" },
  episode_count: { kind: "range", label: "화수", input: "number", min: 1, max: 100000, step: 1, unit: "화", hint: "화" },
  page_count: { kind: "range", label: "페이지 수", input: "number", min: 1, max: 100000, step: 1, unit: "쪽", hint: "쪽" },
  average_score: { kind: "range", label: "평균 평점", input: "number", min: 0, max: 10, step: 0.1, unit: "점", hint: "0–10점" },
  studio: { kind: "options", label: "제작사", control: "tokens" },
  creator: { kind: "options", label: "제작자·저자", control: "tokens" },
  publisher: { kind: "options", label: "출판사/배급사", control: "tokens" },
  platform: { kind: "options", label: "플랫폼", control: "tokens" }
});

export const smartListFieldGroups: Array<{ label: string; fields: SmartListField[] }> = [
  { label: "내 기록", fields: ["status", "score", "has_score", "finished_on", "started_on", "added_on", "repeats", "progress", "has_notes"] },
  { label: "작품 정보", fields: ["category", "genre", "release_status", "upcoming_release", "format", "source", "language", "release_year", "season", "duration", "episode_count", "page_count", "average_score", "studio", "creator", "publisher", "platform"] }
];

/** Periods a date condition can use instead of fixed dates; "" keeps the fixed dates. */
export const smartListDatePeriodOptions: Array<{ label: string; value: SmartListDatePeriod | "" }> = [
  { label: "직접 입력", value: "" },
  { label: "올해", value: "this_year" },
  { label: "지난해", value: "last_year" },
  { label: "이번 달", value: "this_month" },
  { label: "지난달", value: "last_month" },
  { label: "최근 며칠", value: "last_days" },
  { label: "며칠보다 전", value: "before_days" }
];
/** Matches MAX_PERIOD_DAYS in backend/apps/media/smart_lists.py. */
export const MAX_SMART_LIST_PERIOD_DAYS = 36500;

export function isSmartListDayPeriod(period: SmartListDatePeriod | undefined) {
  return period === "last_days" || period === "before_days";
}

/** Matches MAX_SMART_LIST_ITEMS in backend/apps/media/smart_lists.py. */
export const MAX_SMART_LIST_LIMIT = 500;

/** How a result limit picks its works, most wanted first. Title order is left out on purpose. */
export const smartListLimitOrderOptions: Array<{ label: string; value: SmartListLimitOrder }> = [
  { label: "내 점수 높은 순", value: "score" },
  { label: "최근 종료순", value: "finished" },
  { label: "최근 추가순", value: "added" },
  { label: "출시일 최신순", value: "release" },
  { label: "최근 수정순", value: "recent" }
];

export function emptySmartListLimit(): SmartListLimitDraft {
  return { count: "", by: "score" };
}

/** Result order, picked on the list screen. Labels follow the library's sort names and the field labels above. */
export const smartListSortOptions: Array<{ label: string; value: SmartListSort }> = [
  { label: "최근 수정순", value: "recent" },
  { label: "제목순", value: "title" },
  { label: "출시일순", value: "release" },
  { label: "종료일순", value: "finished" },
  { label: "내 점수순", value: "score" },
  { label: "추가일순", value: "added" }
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
  return `${value}${definition.unit ?? ""}`;
}

function describePeriod({ days, period }: SmartListPeriodCondition) {
  if (period === "last_days") return `최근 ${days}일`;
  if (period === "before_days") return `${days}일보다 전`;
  return smartListDatePeriodOptions.find((option) => option.value === period)?.label ?? period;
}

export function describeSmartListCondition(t: Translate, condition: SmartListCondition) {
  const definition = smartListFieldDefinitions(t)[condition.field];
  if ("values" in condition) {
    return `${definition.label}: ${condition.values.map((value) => smartListValueLabel(t, condition.field, value)).join(", ")}`;
  }
  if ("period" in condition) return `${definition.label}: ${describePeriod(condition)}`;
  const { field, max, min } = condition;
  const isDate = smartListFieldDefinitions(t)[field].input === "date";
  if (min !== null && max !== null) {
    return min === max
      ? `${definition.label}: ${formatBound(t, field, min)}`
      : `${definition.label}: ${formatBound(t, field, min)} ~ ${formatBound(t, field, max)}`;
  }
  if (min !== null) return `${definition.label}: ${formatBound(t, field, min)}${isDate ? "부터" : " 이상"}`;
  return `${definition.label}: ${formatBound(t, field, max ?? "")}${isDate ? "까지" : " 이하"}`;
}

export function describeSmartListLimit({ by, count }: SmartListLimit) {
  const order = smartListLimitOrderOptions.find((option) => option.value === by)?.label ?? by;
  return `개수 제한: ${order} ${count}개`;
}
