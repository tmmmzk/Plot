// What seed_e2e (backend/apps/core/management/commands/seed_e2e.py) creates. Keep the two in step.

export const accounts = {
  reader: { email: "reader@e2e.test" },
  other: { email: "other@e2e.test" },
  /** Tracks nothing; its one list holds a work it does not track. */
  empty: { email: "empty@e2e.test" }
} as const;

export type AccountName = keyof typeof accounts;

export const works = {
  /** A movie the tests edit and put back: the plain record path. */
  editable: "탑건: 매버릭",
  /** One season, and a repeats value that differs from its playthrough; its records are edited and put back. */
  series: "체르노빌",
  /** Two seasons, for choosing a season and recording episodes. */
  seasons: "세브란스: 단절",
  /** Two playthroughs, the first with a repeats value that differs from its number. */
  reread: "나미야 잡화점의 기적",
  reading: "해리포터와 아즈카반의 죄수",
  /** Only for adding and deleting a playthrough, so no other test sees its records change. */
  deletable: "중증외상센터",
  /** Played hours with no total. */
  game: "젤다의 전설 야생의 숨결",
  /** Completed, with a date-only release on 2026-03-01. */
  released: "프로젝트 헤일메리",
  /**
   * Timed episodes 10 and 11 at 2026-02-28 23:30 and 2026-03-01 00:30 in Seoul, then date-only
   * episodes 12 and 13 three and ten days after the stack was seeded.
   */
  airing: "바이올렛 에버가든",
  /** Only the other account tracks it, and it is the only manga, so the sidebar counts differ too. */
  othersOnly: "안녕 에리"
} as const;

/**
 * Signs in with an authenticator code after the password, so no session is saved for it up front.
 * The secret is the test value seed_e2e stores for it.
 */
export const twoFactorAccount = { email: "guarded@e2e.test", secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP" } as const;

/** The empty account's seeded list and the work in it. */
export const emptyAccountList = { title: "나중에 볼 것", work: works.editable } as const;

export const readerWorks = [
  works.editable, works.series, works.seasons, works.deletable, works.reread, works.reading, works.game,
  works.released, works.airing
];

export function password() {
  const value = process.env.PLOT_E2E_PASSWORD;
  if (!value) throw new Error("Set PLOT_E2E_PASSWORD to the password seed_e2e gave the accounts");
  return value;
}

/** Where a signed-in session is kept. Outside artifacts/, so session cookies never reach an upload. */
export function authFile(account: AccountName) {
  return `${process.env.PLOT_E2E_AUTH_DIR ?? "playwright/.auth"}/${account}.json`;
}
