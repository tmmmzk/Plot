// What seed_e2e (backend/apps/core/management/commands/seed_e2e.py) creates. Keep the two in step.

export const accounts = {
  reader: { email: "reader@e2e.test" },
  other: { email: "other@e2e.test" }
} as const;

export type AccountName = keyof typeof accounts;

export const works = {
  /** A movie the tests edit and put back: the plain record path. */
  editable: "탑건: 매버릭",
  /** One season; its records are edited and put back. */
  series: "체르노빌",
  /** Two seasons, for choosing a season and recording episodes. */
  seasons: "세브란스: 단절",
  /** Two playthroughs, the first with a repeats value that differs from its number. */
  reread: "나미야 잡화점의 기적",
  reading: "해리포터와 아즈카반의 죄수",
  /** Only the other account tracks it, and it is the only manga, so the sidebar counts differ too. */
  othersOnly: "안녕 에리"
} as const;

export const readerWorks = [works.editable, works.series, works.seasons, works.reread, works.reading];

export function password() {
  const value = process.env.PLOT_E2E_PASSWORD;
  if (!value) throw new Error("Set PLOT_E2E_PASSWORD to the password seed_e2e gave the accounts");
  return value;
}

/** Where a signed-in session is kept. Outside artifacts/, so session cookies never reach an upload. */
export function authFile(account: AccountName) {
  return `${process.env.PLOT_E2E_AUTH_DIR ?? "playwright/.auth"}/${account}.json`;
}
