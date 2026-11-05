import { useMutation, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "../../api/auth";
import { useToast } from "../../components/feedback/Toast";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { dateFormatOptions, themeOptions, timeFormatOptions } from "../../lib/preferenceOptions";
import { SettingsRow, SettingsRows, SettingsSection, SettingsSelectRow, Switch } from "../../components/ui";
import type { UserPreferences, UserPreferencesPatch } from "../../types/preferences";
import { type Language, languageNames, useT } from "../../i18n";
import settingsStyles from "./settings.module.css";

const languageOptions = Object.entries(languageNames) as Array<[Language, string]>;

export function GeneralSettings({ preferences }: { preferences: UserPreferences }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const preferencesMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: updatePreferences,
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated),
    onError: (error) => showToast(error.message, "error")
  });
  const patchPreferences = (patch: UserPreferencesPatch) => preferencesMutation.mutate(patch);

  return (
    <div className={settingsStyles.tabPanel}>
      <SettingsSection className={settingsStyles.selectSettingsSection} title="화면">
        <SettingsRows>
          <SettingsSelectRow
            description={t("settings.general.languageDescription")}
            label={t("settings.general.language")}
            value={preferences.language}
            onChange={(value) => patchPreferences({ language: value as Language })}
            options={languageOptions}
          />
          <SettingsSelectRow
            label="테마"
            value={preferences.theme ?? "system"}
            onChange={(value) => patchPreferences({ theme: value as UserPreferences["theme"] })}
            options={themeOptions(t)}
          />
        </SettingsRows>
      </SettingsSection>
      <SettingsSection className={settingsStyles.selectSettingsSection} title="날짜와 지역">
        <SettingsRows>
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
            options={timeFormatOptions(t)}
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
            description="캘린더의 요일·월 이름, 통계의 숫자, 제목 정렬 순서에 씁니다."
            label="지역"
            value={preferences.locale}
            onChange={(value) => patchPreferences({ locale: value as UserPreferences["locale"] })}
            options={[
              ["ko-KR", "대한민국"],
              ["en-US", "미국"],
              ["ja-JP", "일본"]
            ]}
          />
        </SettingsRows>
      </SettingsSection>
      <SettingsSection className={settingsStyles.selectSettingsSection} title="작품 상세">
        <SettingsRows>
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
        </SettingsRows>
      </SettingsSection>
      <SettingsSection title="기록">
        <SettingsRows>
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
        </SettingsRows>
      </SettingsSection>
    </div>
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
    <SettingsRow className={settingsStyles.toggleSettingsRow} label={label}>
      <Switch checked={checked} label={label} onChange={(event) => onChange(event.target.checked)} />
    </SettingsRow>
  );
}
