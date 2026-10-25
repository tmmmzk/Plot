export type SettingsTabGroup = "personal" | "server" | "about";

/** The settings tabs in menu order; server tabs are for staff only. */
export const settingsTabs = [
  { key: "account", label: "계정", group: "personal" },
  { key: "general", label: "일반", group: "personal" },
  { key: "search", label: "검색", group: "personal" },
  { key: "notifications", label: "알림", group: "personal" },
  { key: "data", label: "데이터", group: "personal" },
  { key: "users", label: "사용자", group: "server" },
  { key: "providers", label: "제공자", group: "server" },
  { key: "login-screen", label: "로그인 화면", group: "server" },
  { key: "info", label: "정보", group: "about" }
] as const satisfies ReadonlyArray<{ key: string; label: string; group: SettingsTabGroup }>;

export type SettingsTab = (typeof settingsTabs)[number]["key"];

/** Older addresses that now open another tab. */
const renamedSettingsTabs = new Map<string, SettingsTab>([["advanced", "data"]]);

export function settingsTabFromPath(value: string | undefined): SettingsTab | undefined {
  if (!value) return undefined;
  return settingsTabs.find((tab) => tab.key === value)?.key ?? renamedSettingsTabs.get(value);
}

export function isStaffSettingsTab(tab: SettingsTab) {
  return settingsTabs.some((item) => item.key === tab && item.group === "server");
}
