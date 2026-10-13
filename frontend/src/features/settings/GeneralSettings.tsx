import { useMutation, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense } from "react";

import { updatePreferences } from "../../api/auth";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { dateFormatOptions, themeOptions, timeFormatOptions } from "../../lib/preferenceOptions";
import { LoadingSpinner, Notice, SettingsSection, Switch } from "../../components/ui";
import type { User } from "../../types/auth";
import type { UserPreferences, UserPreferencesPatch } from "../../types/preferences";
import { SearchSourceSettings } from "./SearchSourceSettings";
import settingsStyles from "./settings.module.css";

const AuthPosterSettingsPanel = lazy(() => import("./admin/AuthPosterSettings"));

export function GeneralSettings({ preferences, user }: { preferences: UserPreferences; user: User }) {
  const queryClient = useQueryClient();
  const preferencesMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: updatePreferences,
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated)
  });
  const patchPreferences = (patch: UserPreferencesPatch) => preferencesMutation.mutate(patch);

  return (
    <div className={settingsStyles.tabPanel}>
      {preferencesMutation.error && <Notice state="error">{preferencesMutation.error.message}</Notice>}
      <SettingsSection className={settingsStyles.displaySettingsSection} title="표시">
        <div className="settingsRows">
          <SettingsSelectRow
            label="테마"
            value={preferences.theme ?? "system"}
            onChange={(value) => patchPreferences({ theme: value as UserPreferences["theme"] })}
            options={themeOptions}
          />
          <SettingsSelectRow
            label="날짜 형식"
            value={preferences.date_format}
            onChange={(value) => patchPreferences({ date_format: value as UserPreferences["date_format"] })}
            options={dateFormatOptions}
          />
          <SettingsSelectRow
            label="시간 형식"
            value={preferences.time_format}
            onChange={(value) => patchPreferences({ time_format: value as UserPreferences["time_format"] })}
            options={timeFormatOptions}
          />
          <SettingsSelectRow
            label="한 주 시작"
            value={preferences.week_starts_on}
            onChange={(value) => patchPreferences({ week_starts_on: value as UserPreferences["week_starts_on"] })}
            options={[
              ["monday", "월요일"],
              ["sunday", "일요일"],
              ["saturday", "토요일"]
            ]}
          />
          <SettingsSelectRow
            label="지역"
            value={preferences.locale}
            onChange={(value) => patchPreferences({ locale: value as UserPreferences["locale"] })}
            options={[
              ["ko-KR", "대한민국"],
              ["en-US", "미국"],
              ["ja-JP", "일본"]
            ]}
          />
          <SettingsSelectRow
            label="추천·연관 작품 열기"
            value={preferences.related_link_behavior}
            onChange={(value) =>
              patchPreferences({ related_link_behavior: value as UserPreferences["related_link_behavior"] })
            }
            options={[
              ["internal", "Plot에서 열기"],
              ["external", "원본 사이트에서 열기"]
            ]}
          />
          <SettingsToggleRow
            checked={!preferences.show_voice_actor_info}
            label="성우 정보 숨기기"
            onChange={(checked) => patchPreferences({ show_voice_actor_info: !checked })}
          />
        </div>
      </SettingsSection>
      <SearchSourceSettings preferences={preferences} />
      <SettingsSection title="기록">
        <div className="settingsRows">
          <SettingsToggleRow
            checked={preferences.set_finished_on_complete}
            label="완료할 때 종료 날짜 입력"
            onChange={(checked) => patchPreferences({ set_finished_on_complete: checked })}
          />
          <SettingsToggleRow
            checked={preferences.set_started_on_progress}
            label="진행을 시작할 때 시작 날짜 입력"
            onChange={(checked) => patchPreferences({ set_started_on_progress: checked })}
          />
          <SettingsToggleRow
            checked={preferences.complete_all_tv_seasons}
            label="TV 본편 완료 시 공개된 모든 시즌도 완료"
            onChange={(checked) => patchPreferences({ complete_all_tv_seasons: checked })}
          />
        </div>
      </SettingsSection>
      {user.is_staff && (
        <Suspense
          fallback={
            <div className="sectionLoading">
              <LoadingSpinner label="로그인 포스터 설정을 불러오는 중입니다" />
            </div>
          }
        >
          <AuthPosterSettingsPanel />
        </Suspense>
      )}
    </div>
  );
}

function SettingsSelectRow({
  label,
  onChange,
  options,
  value
}: {
  label: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<readonly [string, string]>;
  value: string;
}) {
  return (
    <label className="settingsRow">
      <strong>{label}</strong>
      <select onChange={(event) => onChange(event.target.value)} value={value}>
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

function SettingsToggleRow({
  checked,
  label,
  onChange
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className={["settingsRow", settingsStyles.toggleSettingsRow].join(" ")}>
      <strong>{label}</strong>
      <Switch checked={checked} label={label} onChange={(event) => onChange(event.target.checked)} />
    </div>
  );
}
