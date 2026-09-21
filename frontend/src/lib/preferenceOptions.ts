import type { UserPreferences } from "../types/preferences";

export const themeOptions: ReadonlyArray<readonly [UserPreferences["theme"], string]> = [
  ["system", "시스템 설정"],
  ["light", "라이트"],
  ["dark", "다크"]
];

export const dateFormatOptions: ReadonlyArray<readonly [UserPreferences["date_format"], string]> = [
  ["yyyy-mm-dd", "YYYY-MM-DD"],
  ["yyyy.mm.dd", "YYYY.MM.DD"],
  ["dd/mm/yyyy", "DD/MM/YYYY"],
  ["mm/dd/yyyy", "MM/DD/YYYY"]
];

export const timeFormatOptions: ReadonlyArray<readonly [UserPreferences["time_format"], string]> = [
  ["24h", "24시간"],
  ["12h", "12시간"]
];
