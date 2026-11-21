import { useT } from "../../i18n";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import NumberFlow from "@number-flow/react";
import { useQuery } from "@tanstack/react-query";
import { type AnimationEvent, type FormEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { getSmartListOptions, previewSmartList } from "../../api/lists";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { FadeScroll } from "../../components/scroll/FadeScroll";
import { ActionButton, Description, FormFieldLabel, IconButton, Notice, RangeInput, Select, TextInput, ToggleChipGroup, TokenSelect } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { useLeavingItems } from "../../lib/leavingItems";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { queryKeys } from "../../lib/queryKeys";
import type { SmartListDatePeriod, SmartListOptions, SmartListRules } from "../../types/lists";
import {
  areSmartListRulesValid,
  emptySmartListCondition,
  emptySmartListLimit,
  isSmartListDayPeriod,
  isSmartListLimitValid,
  isSmartListRangeValid,
  MAX_SMART_LIST_LIMIT,
  MAX_SMART_LIST_PERIOD_DAYS,
  MAX_SMART_LIST_VALUES,
  normalizeSmartListRules,
  smartListFieldDefinitions,
  smartListDatePeriodOptions,
  smartListFieldGroups,
  smartListLimitOrderOptions,
  smartListRulesDraft,
  smartListValueLabel,
  type SmartListConditionDraft,
  type SmartListLimitDraft
} from "./smartListRules";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";

/** The limit shows as the last rule row, keyed apart from every condition field. */
type RuleRowItem = SmartListConditionDraft | { field: "limit"; limit: SmartListLimitDraft };

const previewDelayMs = 350;

/**
 * Debounced match count for the normalized rules. Invalid rules are never sent, and the last
 * successful counts stay on screen (dimmed) until new ones arrive.
 */
function useSmartListCount(rules: SmartListRules, valid: boolean, initialCount: number) {
  // Rules are compared by content, so edits that normalize to the same rules never refetch.
  const key = JSON.stringify(rules);
  const [initialKey] = useState(key);
  const [settled, setSettled] = useState({ key, rules });
  const [preview, setPreview] = useState({ count: initialCount, total: initialCount });
  useEffect(() => {
    if (!valid) return;
    const timer = window.setTimeout(() => setSettled((current) => current.key === key ? current : { key, rules }), previewDelayMs);
    return () => window.clearTimeout(timer);
  }, [valid, key, rules]);
  const query = useQuery({
    queryKey: queryKeys.lists.smartPreview(settled.key),
    queryFn: ({ signal }) => previewSmartList(settled.rules, signal),
    // Without a limit the saved rules' count is already known from the list, so opening the dialog
    // costs no request. A limit hides how many matched before it, so that one is fetched.
    initialData: settled.key === initialKey && !settled.rules.limit ? { count: initialCount, total: initialCount } : undefined
  });
  const latest = query.data;
  useEffect(() => {
    if (latest) setPreview(latest);
  }, [latest]);
  return { ...preview, error: query.error, stale: !valid || settled.key !== key || query.isFetching || query.isError };
}

function ConditionControl({ condition, disabled, onChange, onRetryOptions, options, optionsFailed }: {
  condition: SmartListConditionDraft;
  disabled: boolean;
  onChange: (condition: SmartListConditionDraft) => void;
  onRetryOptions: () => void;
  options?: SmartListOptions;
  optionsFailed: boolean;
}) {
  const t = useT();
  const definition = smartListFieldDefinitions(t)[condition.field];
  if ("min" in condition) {
    if (definition.kind !== "range") return null;
    const range = <RangeInput
      ariaLabel={definition.label}
      disabled={disabled}
      invalid={!isSmartListRangeValid(t, condition)}
      max={definition.max}
      min={definition.min}
      step={definition.step}
      type={definition.input}
      value={{ min: condition.min, max: condition.max }}
      onChange={({ min, max }) => onChange({ ...condition, min, max })}
    />;
    if (definition.input !== "date") return range;
    const period = condition.period ?? "";
    const dayPeriod = isSmartListDayPeriod(condition.period);
    // Fixed dates and the period pick share one row, so switching keeps what was typed on either side.
    return <div className={styles.smartRuleDate}>
      <span className={styles.smartRulePair}>
        <Select
          aria-label={t("lists.rules.periodLabel", { label: definition.label })}
          disabled={disabled}
          value={period}
          onChange={(event) => onChange({ ...condition, period: (event.target.value || undefined) as SmartListDatePeriod | undefined })}
        >
          {smartListDatePeriodOptions(t).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
        {dayPeriod && <>
          <TextInput
            aria-invalid={!isSmartListRangeValid(t, condition) || undefined}
            aria-label={t("lists.rules.daysLabel", { label: definition.label })}
            disabled={disabled}
            inputMode="numeric"
            max={MAX_SMART_LIST_PERIOD_DAYS}
            min={1}
            placeholder={t("lists.rules.days")}
            step={1}
            type="number"
            value={condition.days ?? ""}
            onChange={(event) => onChange({ ...condition, days: event.target.value })}
          />
          <span aria-hidden="true">{t("lists.rules.dayUnit")}</span>
        </>}
      </span>
      {!period && range}
    </div>;
  }
  const setValues = (values: string[]) => onChange({ ...condition, values });
  if (definition.kind === "choice") {
    return <ToggleChipGroup ariaLabel={definition.label} disabled={disabled} options={definition.options} values={condition.values} onChange={setValues} />;
  }
  if (definition.kind !== "options") return null;
  if (!options && optionsFailed) {
    return <div className={styles.smartRuleOptionsError}>
      <Notice className={styles.smartRuleOptionsNotice} state="error">{t("lists.rules.optionsFailed")}</Notice>
      <ActionButton disabled={disabled} onClick={onRetryOptions} size="compact">{t("detail.retry")}</ActionButton>
    </div>;
  }
  if (!options) return <Description>{t("lists.rules.optionsLoading")}</Description>;
  const available = options[condition.field as keyof SmartListOptions];
  const known = new Set(available.map((option) => option.value));
  // Chosen values stay visible even after they leave the library.
  const values = [...available, ...condition.values.filter((value) => !known.has(value)).map((value) => ({ value, count: 0 }))];
  if (!values.length) return <Description>{t("lists.rules.noOptions", { label: definition.label })}</Description>;
  const label = (value: string) => smartListValueLabel(t, condition.field, value);
  return definition.control === "chips"
    ? <ToggleChipGroup ariaLabel={definition.label} disabled={disabled} options={values.map(({ value }) => ({ label: label(value), value }))} values={condition.values} onChange={setValues} />
    : <TokenSelect
        ariaLabel={t("lists.rules.addValue", { label: definition.label })}
        disabled={disabled}
        emptyLabel={t("lists.rules.noMoreOptions")}
        maxValues={MAX_SMART_LIST_VALUES}
        options={values.map(({ count, value }) => ({ label: label(value), value, detail: count ? t("lists.rules.count", { count }) : undefined }))}
        placeholder={t("lists.rules.addValuePlaceholder", { label: definition.label })}
        values={condition.values}
        onChange={setValues}
      />;
}

function PreviewNumber({ value }: { value: number }) {
  return <NumberFlow format={{ useGrouping: false }} opacityTiming={numberFlowOpacityTiming} spinTiming={numberFlowTransformTiming} transformTiming={numberFlowTransformTiming} value={value} />;
}

function PreviewMatches({ count, total }: { count: number; total?: number }) {
  const t = useT();
  const message = total === undefined
    ? t("lists.rules.matches", { count: "{count}" })
    : t("lists.rules.limitedMatches", { total: "{total}", count: "{count}" });
  return <>{message.split(/(\{count\}|\{total\})/).map((part, index) => (
    part === "{count}" ? <PreviewNumber key={index} value={count} />
      : part === "{total}" ? <PreviewNumber key={index} value={total ?? 0} /> : part
  ))}</>;
}

function LimitControl({ disabled, limit, onChange }: { disabled: boolean; limit: SmartListLimitDraft; onChange: (limit: SmartListLimitDraft) => void }) {
  const t = useT();
  return <span className={styles.smartRulePair}>
    <Select aria-label={t("lists.rules.limitOrder")} disabled={disabled} value={limit.by} onChange={(event) => onChange({ ...limit, by: event.target.value as SmartListLimitDraft["by"] })}>
      {smartListLimitOrderOptions(t).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
    <TextInput
      aria-invalid={!isSmartListLimitValid(limit) || undefined}
      aria-label={t("lists.rules.limitCount")}
      disabled={disabled}
      inputMode="numeric"
      max={MAX_SMART_LIST_LIMIT}
      min={1}
      placeholder={t("lists.rules.countPlaceholder")}
      step={1}
      type="number"
      value={limit.count}
      onChange={(event) => onChange({ ...limit, count: event.target.value })}
    />
    <span aria-hidden="true">{t("lists.rules.countUnit")}</span>
  </span>;
}

/**
 * Slides rows to where they now sit after rows above them leave (FLIP). `beforeShift` is called right
 * before the list changes and remembers where each row is drawn; after the commit a moved row starts
 * back there through an inline transform, which the CSS transition in lists.css then releases. Only
 * transform animates, so the rows never re-lay out frame by frame.
 */
function useRowShift() {
  const listRef = useRef<HTMLDivElement>(null);
  const drawnTops = useRef<Map<string, number> | null>(null);
  const rowsOf = (list: HTMLElement) => Array.from(list.children as HTMLCollectionOf<HTMLElement>);
  const beforeShift = () => {
    const list = listRef.current;
    if (!list) return;
    const tops = drawnTops.current ?? new Map<string, number>();
    rowsOf(list).forEach((row) => {
      const key = row.dataset.field ?? "";
      if (!tops.has(key)) tops.set(key, row.getBoundingClientRect().top);
    });
    drawnTops.current = tops;
  };
  useLayoutEffect(() => {
    const list = listRef.current;
    const tops = drawnTops.current;
    drawnTops.current = null;
    if (!list || !tops) return;
    const rows = rowsOf(list).filter((row) => tops.has(row.dataset.field ?? ""));
    rows.forEach((row) => {
      row.style.transition = "none";
      row.style.transform = "";
    });
    const shifts = rows.map((row) => (tops.get(row.dataset.field ?? "") ?? 0) - row.getBoundingClientRect().top);
    rows.forEach((row, index) => {
      if (Math.abs(shifts[index]) >= 0.5) row.style.transform = `translateY(${shifts[index]}px)`;
    });
    void list.offsetHeight; // commit the start frame so the release below transitions
    rows.forEach((row) => {
      row.style.transition = "";
      row.style.transform = "";
    });
  });
  return [listRef, beforeShift] as const;
}

/**
 * Rows added after the dialog opens rise in like toasts; removed rows fade in place, and only then
 * leave so the rows below slide up (useRowShift). Timing lives in lists.css.
 */
function RuleRow({ added, children, field, leaving, onLeft, scrollArea }: {
  added: boolean;
  children: ReactNode;
  field: string;
  leaving: boolean;
  onLeft: () => void;
  scrollArea: RefObject<HTMLDivElement | null>;
}) {
  const addedByUser = useRef(added);
  useLayoutEffect(() => {
    // A row added after opening lands at the bottom of the list; bring it into view.
    const scroll = scrollArea.current;
    if (addedByUser.current) scroll?.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" });
  }, [scrollArea]);
  const settle = (event: AnimationEvent<HTMLDivElement>) => {
    if (leaving && event.target === event.currentTarget) onLeft();
  };
  return (
    <div
      aria-hidden={leaving || undefined}
      className={cx(styles.smartRuleRow, leaving ? styles.isLeaving : added && styles.isEntering)}
      data-field={field}
    >
      <div className={styles.smartRuleRowBody} onAnimationEnd={settle}>{children}</div>
    </div>
  );
}

export function SmartListRulesDialog({ error, initialCount, initialRules, onClose, onSave, pending }: {
  error?: string;
  initialCount: number;
  initialRules: SmartListRules;
  onClose: () => void;
  onSave: (rules: SmartListRules) => void;
  pending: boolean;
}) {
  const t = useT();
  const [rules, setRules] = useState(() => smartListRulesDraft(initialRules));
  const normalized = useMemo(() => normalizeSmartListRules(t, rules), [t, rules]);
  const [savedKey] = useState(() => JSON.stringify(normalized));
  const rowItems = useMemo<RuleRowItem[]>(
    () => rules.limit ? [...rules.conditions, { field: "limit", limit: rules.limit }] : rules.conditions,
    [rules.conditions, rules.limit]
  );
  const [rows, finishLeaving] = useLeavingItems(rowItems, (item) => item.field);
  const [rowListRef, beforeRowShift] = useRowShift();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const valid = areSmartListRulesValid(t, rules);
  const preview = useSmartListCount(normalized, valid, initialCount);
  const optionsQuery = useQuery({ queryKey: queryKeys.lists.smartOptions, queryFn: ({ signal }) => getSmartListOptions(signal) });
  const changed = JSON.stringify(normalized) !== savedKey;
  // Normalizing turns an invalid bound into null, so an invalid value counts as input to keep.
  const dirty = changed || !valid;
  const usedFields = new Set(rules.conditions.map((condition) => condition.field));
  const availableGroups = smartListFieldGroups(t)
    .map((group) => ({ ...group, fields: group.fields.filter((field) => !usedFields.has(field)) }))
    .filter((group) => group.fields.length > 0);
  const updateConditions = (update: (conditions: SmartListConditionDraft[]) => SmartListConditionDraft[]) => (
    setRules((current) => ({ ...current, conditions: update(current.conditions) }))
  );
  const setLimit = (limit: SmartListLimitDraft | null) => setRules((current) => ({ ...current, limit }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending && changed && valid) onSave(normalized);
  };

  return (
    <DialogFrame
      className={styles.smartRulesDialog}
      closeDisabled={pending}
      dirty={dirty}
      discardDescription={t("lists.rules.unsaved")}
      onClose={onClose}
      title={t("lists.rules.edit")}
    >
      <form className={styles.smartRuleForm} onSubmit={submit}>
        <FadeScroll className={styles.smartRuleScroll} contentKey={rules.conditions.length} frameClassName={styles.smartRuleScrollFrame} scrollRef={scrollRef}>
          {rows.length === 0 && <Description>{t("lists.rules.empty")}</Description>}
          <div className={styles.smartRuleRows} ref={rowListRef}>
            {rows.map(({ added, item: condition, leaving }) => {
              const isLimit = "limit" in condition;
              const definition = isLimit ? undefined : smartListFieldDefinitions(t)[condition.field];
              const label = definition?.label ?? t("lists.rules.limit");
              const hint = definition?.kind === "range" ? definition.hint : undefined;
              const disabled = pending || leaving;
              return (
                <RuleRow
                  added={added}
                  field={condition.field}
                  key={condition.field}
                  leaving={leaving}
                  onLeft={() => {
                    beforeRowShift();
                    finishLeaving(condition.field);
                  }}
                  scrollArea={scrollRef}
                >
                  <div className={styles.smartRuleRowHeading}>
                    <FormFieldLabel>{label}{hint && <span className={styles.smartRuleHint}>({hint})</span>}</FormFieldLabel>
                    <IconButton
                      className={styles.smartRuleRemove}
                      disabled={disabled}
                      label={isLimit ? t("lists.rules.removeLimit") : t("lists.rules.remove", { label })}
                      onClick={() => isLimit ? setLimit(null) : updateConditions((conditions) => conditions.filter((item) => item.field !== condition.field))}
                    >
                      <FontAwesomeIcon icon={faXmark} />
                    </IconButton>
                  </div>
                  {isLimit ? <LimitControl disabled={disabled} limit={condition.limit} onChange={setLimit} /> : <ConditionControl
                    condition={condition}
                    disabled={disabled}
                    options={optionsQuery.data}
                    optionsFailed={optionsQuery.isError}
                    onRetryOptions={() => void optionsQuery.refetch()}
                    onChange={(next) => updateConditions((conditions) => conditions.map((item) => item.field === next.field ? next : item))}
                  />}
                </RuleRow>
              );
            })}
          </div>
        </FadeScroll>

        {(availableGroups.length > 0 || !rules.limit) && <Select
          aria-label={t("lists.rules.add")}
          disabled={pending}
          value=""
          onChange={(event) => {
            if (event.target.value === "limit") {
              setLimit(emptySmartListLimit());
              return;
            }
            const field = availableGroups.flatMap((group) => group.fields).find((candidate) => candidate === event.target.value);
            if (!field) return;
            updateConditions((conditions) => [...conditions, emptySmartListCondition(t, field)]);
          }}
        >
          <option value="">{t("lists.rules.addPlaceholder")}</option>
          {availableGroups.map((group) => <optgroup key={group.label} label={group.label}>
            {group.fields.map((field) => <option key={field} value={field}>{smartListFieldDefinitions(t)[field].label}</option>)}
          </optgroup>)}
          {!rules.limit && <optgroup label={t("lists.rules.result")}><option value="limit">{t("lists.rules.limit")}</option></optgroup>}
        </Select>}

        {preview.error && <Notice state="error">{t("lists.rules.previewFailed", { error: preview.error.message })}</Notice>}
        {error && <Notice state="error">{error}</Notice>}
        <div className={styles.smartRulesDialogActions}>
          <span aria-live="polite" className={styles.smartListMatchCount} data-stale={preview.stale || undefined}>
            {normalized.limit
              ? <PreviewMatches count={preview.count} total={preview.total} />
              : <PreviewMatches count={preview.count} />}
          </span>
          <ActionButton className={styles.smartRulesSave} disabled={!changed || !valid} loading={pending} loadingLabel={t("common.artworkFocusStage.saving")} type="submit" variant="primary">{t("common.artworkFocusStage.save")}</ActionButton>
        </div>
      </form>
    </DialogFrame>
  );
}
