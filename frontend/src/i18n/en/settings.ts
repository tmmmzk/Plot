import type { Translation } from "../ko";

export const settings: Translation["settings"] = {
  tabs: {
    account: "Account",
    general: "General",
    search: "Search",
    notifications: "Notifications",
    data: "Data",
    users: "Users",
    providers: "Providers",
    "login-screen": "Login screen",
    info: "About"
  },
  general: {
    language: "Language",
    languageDescription: "Language for menus, buttons, and messages."
  },
  options: {
    theme: { system: "System", light: "Light", dark: "Dark" },
    timeFormat: { "24h": "24-hour", "12h": "12-hour" }
  }
};
