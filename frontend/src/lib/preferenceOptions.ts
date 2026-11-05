import type { Translate } from "../i18n";
import type { UserPreferences } from "../types/preferences";

export const themeOptions = (t: Translate): ReadonlyArray<readonly [UserPreferences["theme"], string]> => [
  ["system", t("settings.options.theme.system")],
  ["light", t("settings.options.theme.light")],
  ["dark", t("settings.options.theme.dark")]
];

export const dateFormatOptions: ReadonlyArray<readonly [UserPreferences["date_format"], string]> = [
  ["yyyy-mm-dd", "YYYY-MM-DD"],
  ["yyyy.mm.dd", "YYYY.MM.DD"],
  ["dd/mm/yyyy", "DD/MM/YYYY"],
  ["mm/dd/yyyy", "MM/DD/YYYY"]
];

export const timeFormatOptions = (t: Translate): ReadonlyArray<readonly [UserPreferences["time_format"], string]> => [
  ["24h", t("settings.options.timeFormat.24h")],
  ["12h", t("settings.options.timeFormat.12h")]
];
