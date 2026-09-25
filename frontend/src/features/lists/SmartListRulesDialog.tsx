import { faXmark } from "@fortawesome/free-solid-svg-icons";
import NumberFlow from "@number-flow/react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { getSmartListOptions, previewSmartList } from "../../api/lists";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { FadeScroll } from "../../components/scroll/FadeScroll";
import { ActionButton, IconButton, Notice, RangeInput, ToggleChipGroup, TokenSelect } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { queryKeys } from "../../lib/queryKeys";
import type { SmartListCondition, SmartListField, SmartListOptions, SmartListRules } from "../../types/lists";
import { SmartListRuleSummary } from "./SmartListRuleSummary";
import {
  areSmartListRulesValid,
  emptySmartListCondition,
  isSmartListRangeValid,
  MAX_SMART_LIST_VALUES,
  normalizeSmartListRules,
  smartListFieldDefinitions,
  smartListFieldGroups,
  smartListValueLabel
} from "./smartListRules";

const previewDelayMs = 350;

/**
 * Debounced match count. Unfilled conditions are ignored, invalid ranges are never sent, and the
 * last successful count stays on screen (dimmed) until a new one arrives.
 */
function useSmartListCount(rules: SmartListRules, initialCount: number) {
  const valid = areSmartListRulesValid(rules);
  const key = JSON.stringify(normalizeSmartListRules(rules));
  const [initialKey] = useState(key);
  const [settledKey, setSettledKey] = useState(key);
  const [count, setCount] = useState(initialCount);
  useEffect(() => {
    if (!valid) return;
    const timer = window.setTimeout(() => setSettledKey(key), previewDelayMs);
    return () => window.clearTimeout(timer);
  }, [valid, key]);
  const query = useQuery({
    queryKey: queryKeys.lists.smartPreview(settledKey),
    queryFn: ({ signal }) => previewSmartList(JSON.parse(settledKey) as SmartListRules, signal),
    // The saved rules' count is already known from the list, so opening the dialog costs no request.
    initialData: settledKey === initialKey ? { count: initialCount } : undefined
  });
  const latest = query.data?.count;
  useEffect(() => {
    if (latest !== undefined) setCount(latest);
  }, [latest]);
  return { count, error: query.error, stale: !valid || settledKey !== key || query.isFetching || query.isError };
}

function ConditionControl({ condition, disabled, onChange, onRetryOptions, options, optionsFailed }: {
  condition: SmartListCondition;
  disabled: boolean;
  onChange: (condition: SmartListCondition) => void;
  onRetryOptions: () => void;
  options?: SmartListOptions;
  optionsFailed: boolean;
}) {
  const definition = smartListFieldDefinitions[condition.field];
  if ("min" in condition) {
    if (definition.kind !== "range") return null;
    return <RangeInput
      ariaLabel={definition.label}
      disabled={disabled}
      invalid={!isSmartListRangeValid(condition)}
      max={definition.max}
      min={definition.min}
      step={definition.step}
      type={definition.input}
      value={{ min: String(condition.min ?? ""), max: String(condition.max ?? "") }}
      onChange={({ min, max }) => onChange({ ...condition, min, max })}
    />;
  }
  const setValues = (values: string[]) => onChange({ ...condition, values });
  if (definition.kind === "choice") {
    return <ToggleChipGroup ariaLabel={definition.label} disabled={disabled} options={definition.options} values={condition.values} onChange={setValues} />;
  }
  if (definition.kind !== "options") return null;
  if (!options && optionsFailed) {
    return <div className="smartRuleOptionsError">
      <Notice state="error">선택지를 불러오지 못했습니다.</Notice>
      <ActionButton disabled={disabled} onClick={onRetryOptions} size="compact">다시 시도</ActionButton>
    </div>;
  }
  if (!options) return <p className="settingsDescription">선택지를 불러오는 중입니다</p>;
  const available = options[condition.field as keyof SmartListOptions];
  const known = new Set(available.map((option) => option.value));
  // Chosen values stay visible even after they leave the library.
  const values = [...available, ...condition.values.filter((value) => !known.has(value)).map((value) => ({ value, count: 0 }))];
  if (!values.length) return <p className="settingsDescription">라이브러리에 {definition.label} 정보가 있는 작품이 없습니다</p>;
  const label = (value: string) => smartListValueLabel(condition.field, value);
  return definition.control === "chips"
    ? <ToggleChipGroup ariaLabel={definition.label} disabled={disabled} options={values.map(({ value }) => ({ label: label(value), value }))} values={condition.values} onChange={setValues} />
    : <TokenSelect
        ariaLabel={`${definition.label} 추가`}
        disabled={disabled}
        emptyLabel="더 추가할 항목이 없습니다"
        maxValues={MAX_SMART_LIST_VALUES}
        options={values.map(({ count, value }) => ({ label: label(value), value, detail: count ? `${count}개` : undefined }))}
        placeholder={`${definition.label} 추가…`}
        values={condition.values}
        onChange={setValues}
      />;
}

export function SmartListRulesDialog({ dismiss, error, initialCount, initialRules, onClose, onSave, pending }: {
  dismiss: boolean;
  error?: string;
  initialCount: number;
  initialRules: SmartListRules;
  onClose: () => void;
  onSave: (rules: SmartListRules) => void;
  pending: boolean;
}) {
  const [rules, setRules] = useState(initialRules);
  // New rows land above the toolbar; bring the one just added into view.
  const addedField = useRef<SmartListField>();
  const preview = useSmartListCount(rules, initialCount);
  const optionsQuery = useQuery({ queryKey: queryKeys.lists.smartOptions, queryFn: ({ signal }) => getSmartListOptions(signal) });
  const valid = areSmartListRulesValid(rules);
  const changed = JSON.stringify(normalizeSmartListRules(rules)) !== JSON.stringify(normalizeSmartListRules(initialRules));
  const usedFields = new Set(rules.conditions.map((condition) => condition.field));
  const availableGroups = smartListFieldGroups
    .map((group) => ({ ...group, fields: group.fields.filter((field) => !usedFields.has(field)) }))
    .filter((group) => group.fields.length > 0);
  const updateConditions = (update: (conditions: SmartListCondition[]) => SmartListCondition[]) => (
    setRules((current) => ({ ...current, conditions: update(current.conditions) }))
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending && changed && valid) onSave(normalizeSmartListRules(rules));
  };

  return (
    <DialogFrame dismiss={dismiss} className="smartRulesDialog" closeDisabled={pending} onClose={onClose} title="조건 편집">
      <form className="smartRuleForm" onSubmit={submit}>
        <FadeScroll className="smartRuleScroll" contentKey={rules.conditions.length} frameClassName="smartRuleScrollFrame">
          {rules.conditions.length === 0 && <p className="settingsDescription">조건을 추가하지 않으면 라이브러리의 모든 작품이 들어갑니다. 조건을 여러 개 추가하면 모두 만족하는 작품만 남습니다.</p>}
          {rules.conditions.map((condition, index) => {
            const { label } = smartListFieldDefinitions[condition.field];
            return (
              <div
                className="smartRuleRow"
                key={condition.field}
                ref={(element) => {
                  if (!element || addedField.current !== condition.field) return;
                  addedField.current = undefined;
                  const scroll = element.parentElement;
                  scroll?.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" });
                }}
              >
                <div className="smartRuleRowHeading">
                  <span className="formFieldLabel">{label}</span>
                  <IconButton className="smartRuleRemove" disabled={pending} label={`${label} 조건 삭제`} onClick={() => updateConditions((conditions) => conditions.filter((_, itemIndex) => itemIndex !== index))}>
                    <FontAwesomeIcon icon={faXmark} />
                  </IconButton>
                </div>
                <ConditionControl
                  condition={condition}
                  disabled={pending}
                  options={optionsQuery.data}
                  optionsFailed={optionsQuery.isError}
                  onRetryOptions={() => void optionsQuery.refetch()}
                  onChange={(next) => updateConditions((conditions) => conditions.map((item, itemIndex) => itemIndex === index ? next : item))}
                />
              </div>
            );
          })}
        </FadeScroll>

        <div className="smartRuleToolbar">
          {availableGroups.length > 0 && <select
            aria-label="조건 추가"
            className="formControl"
            disabled={pending}
            value=""
            onChange={(event) => {
              const field = availableGroups.flatMap((group) => group.fields).find((candidate) => candidate === event.target.value);
              if (!field) return;
              addedField.current = field;
              updateConditions((conditions) => [...conditions, emptySmartListCondition(field)]);
            }}
          >
            <option value="">조건 추가…</option>
            {availableGroups.map((group) => <optgroup key={group.label} label={group.label}>
              {group.fields.map((field) => <option key={field} value={field}>{smartListFieldDefinitions[field].label}</option>)}
            </optgroup>)}
          </select>}
          <SmartListRuleSummary rules={rules} />
        </div>

        {preview.error && <Notice state="error">결과 개수를 불러오지 못했습니다. {preview.error.message}</Notice>}
        {error && <Notice state="error">{error}</Notice>}
        <div className="smartRulesDialogActions">
          <span aria-live="polite" className="smartListMatchCount" data-stale={preview.stale || undefined}>
            <NumberFlow format={{ useGrouping: false }} opacityTiming={numberFlowOpacityTiming} spinTiming={numberFlowTransformTiming} transformTiming={numberFlowTransformTiming} value={preview.count} />개 일치
          </span>
          <ActionButton className="saveButton" disabled={!changed || !valid} loading={pending} loadingLabel="저장 중" type="submit" variant="primary">저장</ActionButton>
        </div>
      </form>
    </DialogFrame>
  );
}
