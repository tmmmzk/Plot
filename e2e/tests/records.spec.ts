import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { detailPath, seasonPath, type Entry, type PlotApi } from "./api";
import { works } from "./data";

// The record form sends its whole draft back on save. These flows catch the form sending something
// the user did not change, or a save that other screens do not pick up.

function savedResponse(page: Page, method: "PATCH" | "POST") {
  return page.waitForResponse((response) =>
    response.request().method() === method && /\/api\/media\/trackings\/\d+(\/.*)?$/.test(new URL(response.url()).pathname));
}

async function newEventKinds(api: PlotApi, entries: Entry[], before: Set<number>) {
  const events = (await Promise.all(entries.map((entry) => api.events(entry)))).flat();
  return [...new Set(events.filter((event) => !before.has(event.id)).map((event) => event.kind))];
}

async function eventIds(api: PlotApi, entries: Entry[]) {
  return new Set((await Promise.all(entries.map((entry) => api.events(entry)))).flat().map((event) => event.id));
}

// These tests set every value they check, not only the one they change: a retry must not start from
// what a broken save left behind and then take it for the right value.
test.describe("saving only a score keeps everything else", () => {
  test("an older book playthrough keeps its status, progress, and repeats", async ({ page, api }) => {
    await api.keepPlaythroughs(works.reread, 2);
    const kept = { status: "completed", progress: 456 };
    const first = await api.resetEntry(await api.entry(works.reread, { playthrough: 1 }), { status: kept.status, progress: { value: kept.progress }, score: null });
    expect({ status: first.status, progress: first.progress.value }).toEqual(kept);
    expect(await api.legacyRepeats(first)).toBe(3);
    const before = await eventIds(api, [first]);

    await page.goto(detailPath(first));
    const card = page.getByRole("region", { name: "독서 기록" }).getByRole("article").filter({ hasText: "완료" });
    await card.getByRole("button", { name: "독서 기록 수정", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "기록 편집" });
    await dialog.getByRole("spinbutton", { name: "점수" }).fill("7");
    const saved = savedResponse(page, "PATCH");
    await dialog.getByRole("button", { name: "저장" }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    const after = await api.entry(works.reread, { playthrough: 1 });
    expect({ status: after.status, progress: after.progress.value, score: after.score })
      .toEqual({ ...kept, score: 7 });
    expect(await api.legacyRepeats(after)).toBe(3);
    // Nothing but the score shows up in the history either, such as a made-up repeats change.
    expect(await newEventKinds(api, [first], before)).toEqual(["score_changed"]);
  });

  test("a TV record keeps its season's status and episodes", async ({ page, api }) => {
    await api.keepPlaythroughs(works.series, 1);
    // Set on the parent, the values go to its season and back, as a save from the screen does.
    const kept = { status: "in_progress", progress: 2 };
    const parent = await api.resetEntry(await api.entry(works.series), { status: kept.status, progress: { value: kept.progress }, score: null });
    const season = await api.entry(works.series, { season: 1 });
    for (const entry of [parent, season]) {
      expect({ status: entry.status, progress: entry.progress.value }).toEqual(kept);
      expect(await api.legacyRepeats(entry)).toBe(3);
    }
    const before = await eventIds(api, [parent, season]);

    await page.goto(detailPath(parent));
    await page.getByRole("button", { name: "최근 시청 기록 수정" }).click();
    const dialog = page.getByRole("dialog", { name: "기록 편집" });
    await dialog.getByRole("spinbutton", { name: "점수" }).fill("9");
    const saved = savedResponse(page, "PATCH");
    await dialog.getByRole("button", { name: "저장" }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    // The score is saved on the season and mirrored to its parent, so each record has it and a score
    // change of its own, and nothing else.
    for (const [original, saved] of [[parent, await api.entry(works.series)], [season, await api.entry(works.series, { season: 1 })]]) {
      expect({ status: saved.status, progress: saved.progress.value, score: saved.score })
        .toEqual({ ...kept, score: 9 });
      expect(await api.legacyRepeats(saved)).toBe(3);
      expect(await newEventKinds(api, [original], before)).toEqual(["score_changed"]);
    }
  });
});

test.describe("adding a playthrough", () => {
  test("a book's new playthrough becomes the one the detail and library show", async ({ page, api }) => {
    await api.keepPlaythroughs(works.reread, 2);
    const latest = await api.entry(works.reread);
    await page.goto(detailPath(latest));

    await page.getByRole("button", { name: "기록 추가" }).click();
    const dialog = page.getByRole("dialog", { name: "기록 추가" });
    await expect(dialog.getByRole("spinbutton", { name: "회차" })).toHaveValue("3");
    await dialog.getByRole("combobox", { name: "상태" }).selectOption({ label: "계획됨" });
    const saved = savedResponse(page, "POST");
    await dialog.getByRole("button", { name: "저장" }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "독서 기록" }).getByText("계획됨 · 3회차")).toBeVisible();
    await expect(page.getByRole("button", { name: "최근 독서 기록 수정" })).toHaveText("계획됨");
    // The library lists a work once, by its latest playthrough.
    await page.getByRole("navigation", { name: "라이브러리" }).getByRole("button", { name: /^도서 \d+$/ }).click();
    const library = page.getByRole("main");
    await expect(library.getByRole("heading", { name: "도서", level: 1 })).toBeVisible();
    await expect(library.getByRole("button", { name: new RegExp(`^${works.reread}`) })).toHaveCount(1);
    await expect(library.getByRole("heading", { name: "계획됨", level: 2 })).toBeVisible();
  });

  test("a TV work records a season chosen from its detail screen", async ({ page, api }) => {
    await api.keepPlaythroughs(works.seasons, 1);
    const entry = await api.entry(works.seasons);
    await page.goto(detailPath(entry));

    await page.getByRole("button", { name: "기록 추가" }).click();
    const dialog = page.getByRole("dialog", { name: "기록 추가" });
    await dialog.getByRole("combobox", { name: "시즌" }).selectOption({ label: "시즌 2" });
    await expect(dialog.getByRole("spinbutton", { name: "전체 진행량" })).toHaveValue("10");
    await dialog.getByRole("combobox", { name: "상태" }).selectOption({ label: "진행 중" });
    const saved = savedResponse(page, "POST");
    await dialog.getByRole("button", { name: "저장" }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "시즌" }).getByRole("button", { name: /^TV 시즌 2 진행 중/ })).toBeVisible();
    await page.getByRole("navigation", { name: "라이브러리" }).getByRole("button", { name: /^TV 시리즈/ }).click();
    await expect(page.getByRole("heading", { name: "TV 시리즈", level: 1 })).toBeVisible();
    // Season 2 was the only season without a record, so its card leaves that group for the watched ones.
    await expect(page.getByRole("button", { name: `${works.seasons} · 시즌 2`, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "기록 없음", level: 2 })).toHaveCount(0);
  });

  test("a TV season records another playthrough from its own screen", async ({ page, api }) => {
    await api.keepPlaythroughs(works.seasons, 1);
    const entry = await api.entry(works.seasons);
    await page.goto(seasonPath(entry, 1));
    await expect(page.getByRole("heading", { name: `${works.seasons} · 시즌 1`, level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "기록 추가" }).click();
    const dialog = page.getByRole("dialog", { name: "기록 추가" });
    await expect(dialog.getByRole("spinbutton", { name: "회차" })).toHaveValue("2");
    await dialog.getByRole("combobox", { name: "상태" }).selectOption({ label: "계획됨" });
    const saved = savedResponse(page, "POST");
    await dialog.getByRole("button", { name: "저장" }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "시청 기록" }).getByText("계획됨 · 2회차")).toBeVisible();
    expect((await api.entry(works.seasons, { season: 1 })).scope.playthrough).toBe(2);
  });
});

test("deleting a TV playthrough takes its season along and leaves the earlier one on every screen", async ({ page, api }) => {
  await api.keepPlaythroughs(works.deletable, 1);
  const added = await api.addSeasonPlaythrough(works.deletable, 1);
  expect(added.scope.playthrough).toBe(2);

  // Load the TV series screen first, so a stale cache would still show the deleted playthrough.
  await page.goto("/tv/series");
  const card = (summary: string) => page.getByRole("button", { name: `${works.deletable} · 시즌 1${summary}`, exact: true });
  await expect(card("")).toBeVisible();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });
  await card("").click();
  await expect(page.getByRole("heading", { name: `${works.deletable} · 시즌 1`, level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "최근 시청 기록 수정" }).click();
  const dialog = page.getByRole("dialog", { name: "기록 편집" });
  await dialog.getByRole("button", { name: "기록 삭제" }).click();
  const deleted = page.waitForResponse((response) => response.request().method() === "DELETE");
  await page.getByRole("alertdialog").getByRole("button", { name: /삭제/ }).click();
  expect((await deleted).status()).toBe(200);

  const left = await api.entries(works.deletable);
  expect(left.map((entry) => `${entry.scope.season_number === null ? "work" : `season ${entry.scope.season_number}`} #${entry.scope.playthrough}`).sort())
    .toEqual(["season 1 #1", "work #1"]);
  await page.getByRole("navigation", { name: "라이브러리" }).getByRole("button", { name: /^TV 시리즈/ }).click();
  await expect(card(": 에피소드 1 / 8")).toBeVisible();
  await expect(card("")).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});

test("changing a record's category moves the work to that tab of the library already loaded", async ({ page, api }) => {
  const entry = await api.resetCategory(await api.entry(works.reading), null);
  expect(entry.item.classification.effective).toBe("book");
  const tab = (name: string) => page.getByRole("navigation", { name: "라이브러리" }).getByRole("button", { name: new RegExp(`^${name} \\d+$`) });
  const listed = page.getByRole("main").getByRole("button", { name: new RegExp(`^${works.reading}`) });

  await page.goto("/");
  await tab("도서").click();
  await expect(listed).toBeVisible();
  await listed.click();
  await page.getByRole("button", { name: "최근 독서 기록 수정" }).click();
  const dialog = page.getByRole("dialog", { name: "기록 편집" });
  await dialog.getByRole("combobox", { name: "카테고리" }).selectOption({ label: "만화" });
  // The category is the work's, so it goes to the work's address and the unchanged record is not sent again.
  const recordSaves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/api/media/trackings/")) recordSaves.push(request.url());
  });
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/media/items/${entry.item.id}`);
  await dialog.getByRole("button", { name: "저장" }).click();
  expect((await saved).request().postDataJSON()).toEqual({ library_category_override: "manga" });
  await expect(dialog).toBeHidden();
  expect(recordSaves).toEqual([]);

  await tab("만화").click();
  await expect(page.getByRole("heading", { name: "만화", level: 1 })).toBeVisible();
  await expect(listed).toBeVisible();
  await tab("도서").click();
  await expect(page.getByRole("heading", { name: "도서", level: 1 })).toBeVisible();
  await expect(listed).toHaveCount(0);
});
