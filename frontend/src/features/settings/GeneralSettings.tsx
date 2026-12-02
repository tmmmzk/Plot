import { useMutation, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "../../api/auth";
import { useToast } from "../../components/feedback/Toast";
import { preferencesMutationScope } from "../../lib/preferences";
import { putChanged } from "../../lib/mutationQueue";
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
    onSuccess: async (updated, patch) => {
      await putChanged(queryClient, queryKeys.preferences, () => updated);
      // Titles sort by the region's collation, so the library and the lists read their order again.
      if (patch.locale) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.library.root });
        void queryClient.invalidateQueries({ queryKey: queryKeys.lists.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.lists.detailRoot });
      }
    },
    onError: (error) => showToast(error.message, "error")
  });
  const patchPreferences = (patch: UserPreferencesPatch) => preferencesMutation.mutate(patch);
  // One save at a time: while one is on its way the controls wait, so a tap never looks lost on a slow connection.
  const saving = preferencesMutation.isPending;

  return (
    <div className={settingsStyles.tabPanel}>
      <SettingsSection className={settingsStyles.selectSettingsSection} title={t("settings.general.display")}>
        <SettingsRows>
          <SettingsSelectRow
            disabled={saving}
            description={t("settings.general.languageDescription")}
            label={t("settings.general.language")}
            value={preferences.language}
            onChange={(value) => patchPreferences({ language: value as Language })}
            options={languageOptions}
          />
          <SettingsSelectRow
            disabled={saving}
            label={t("settings.general.theme")}
            value={preferences.theme ?? "system"}
            onChange={(value) => patchPreferences({ theme: value as UserPreferences["theme"] })}
            options={themeOptions(t)}
          />
        </SettingsRows>
      </SettingsSection>
      <SettingsSection className={settingsStyles.selectSettingsSection} title={t("settings.general.dateAndRegion")}>
        <SettingsRows>
          <SettingsSelectRow
            disabled={saving}
            label={t("settings.general.dateFormat")}
            value={preferences.date_format}
            onChange={(value) => patchPreferences({ date_format: value as UserPreferences["date_format"] })}
            options={dateFormatOptions}
          />
          <SettingsSelectRow
            disabled={saving}
            label={t("settings.general.timeFormat")}
            value={preferences.time_format}
            onChange={(value) => patchPreferences({ time_format: value as UserPreferences["time_format"] })}
            options={timeFormatOptions(t)}
          />
          <SettingsSelectRow
            disabled={saving}
            label={t("settings.general.weekStart")}
            value={preferences.week_starts_on}
            onChange={(value) => patchPreferences({ week_starts_on: value as UserPreferences["week_starts_on"] })}
            options={[
              ["monday", t("settings.general.monday")],
              ["sunday", t("settings.general.sunday")],
              ["saturday", t("settings.general.saturday")]
            ]}
          />
          <SettingsSelectRow
            disabled={saving}
            description={t("settings.general.localeDescription")}
            label={t("settings.general.locale")}
            value={preferences.locale}
            onChange={(value) => patchPreferences({ locale: value as UserPreferences["locale"] })}
            options={[
              ["ko-KR", t("settings.general.korea")],
              ["en-US", t("settings.general.unitedStates")],
              ["ja-JP", t("settings.general.japan")]
            ]}
          />
        </SettingsRows>
      </SettingsSection>
      <SettingsSection className={settingsStyles.selectSettingsSection} title={t("settings.general.workDetails")}>
        <SettingsRows>
          <SettingsSelectRow
            disabled={saving}
            label={t("settings.general.relatedLinks")}
            value={preferences.related_link_behavior}
            onChange={(value) =>
              patchPreferences({ related_link_behavior: value as UserPreferences["related_link_behavior"] })
            }
            options={[
              ["internal", t("settings.general.internal")],
              ["external", t("settings.general.external")]
            ]}
          />
          <SettingsToggleRow
            disabled={saving}
            checked={!preferences.show_voice_actor_info}
            label={t("settings.general.hideVoiceActors")}
            onChange={(checked) => patchPreferences({ show_voice_actor_info: !checked })}
          />
        </SettingsRows>
      </SettingsSection>
      <SettingsSection title={t("settings.general.records")}>
        <SettingsRows>
          <SettingsToggleRow
            disabled={saving}
            checked={preferences.set_finished_on_complete}
            label={t("settings.general.setFinished")}
            onChange={(checked) => patchPreferences({ set_finished_on_complete: checked })}
          />
          <SettingsToggleRow
            disabled={saving}
            checked={preferences.set_started_on_progress}
            label={t("settings.general.setStarted")}
            onChange={(checked) => patchPreferences({ set_started_on_progress: checked })}
          />
          <SettingsToggleRow
            disabled={saving}
            checked={preferences.complete_all_tv_seasons}
            label={t("settings.general.completeTvSeasons")}
            onChange={(checked) => patchPreferences({ complete_all_tv_seasons: checked })}
          />
        </SettingsRows>
      </SettingsSection>
    </div>
  );
}

function SettingsToggleRow({
  checked,
  disabled,
  label,
  onChange
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <SettingsRow className={settingsStyles.toggleSettingsRow} label={label}>
      <Switch checked={checked} disabled={disabled} label={label} onChange={(event) => onChange(event.target.checked)} />
    </SettingsRow>
  );
}
