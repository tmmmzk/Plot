type SettingsTabGroup = "personal" | "server" | "about";

/** The settings tabs in menu order; server tabs are for staff only. Each is named by `settings.tabs.<key>`. */
export const settingsTabs = [
  { key: "account", group: "personal" },
  { key: "general", group: "personal" },
  { key: "search", group: "personal" },
  { key: "notifications", group: "personal" },
  { key: "data", group: "personal" },
  { key: "users", group: "server" },
  { key: "providers", group: "server" },
  { key: "login-screen", group: "server" },
  { key: "info", group: "about" }
] as const satisfies ReadonlyArray<{ key: string; group: SettingsTabGroup }>;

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
