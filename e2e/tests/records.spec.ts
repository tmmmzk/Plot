import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { detailPath, seasonPath, type Entry, type PlotApi } from "./api";
import { works } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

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
    const card = page.getByRole("region", { name: "독서 기록" }).getByRole("article").filter({ hasText: ko.media.statuses.completed });
    await card.getByRole("button", { name: ko.detail.records.edit.split("{record}")[0].replace("{label}", ko.common.librarySelectors.readingRecords) }).click();
    const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
    await dialog.getByRole("spinbutton", { name: ko.tracking.form.score }).fill("7");
    const saved = savedResponse(page, "PATCH");
    await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    const after = await api.entry(works.reread, { playthrough: 1 });
    expect({ status: after.status, progress: after.progress.value, score: after.score })
      .toEqual({ ...kept, score: 7 });
    expect(await api.legacyRepeats(after)).toBe(3);
    // Nothing but the score shows up in the history either, such as a made-up repeats change.
    expect(await newEventKinds(api, [first], before)).toEqual(["score_changed"]);
  });

  test("a TV series keeps its own score apart from its season's", async ({ page, api }) => {
    await api.keepPlaythroughs(works.series, 1);
    // The series counts its progress from the season.
    const kept = { status: "in_progress", progress: 2 };
    const season = await api.resetEntry(await api.entry(works.series, { season: 1 }), { status: kept.status, progress: { value: kept.progress }, score: null });
    const parent = await api.resetEntry(await api.entry(works.series), { status: kept.status, score: null });
    for (const entry of [parent, season]) {
      expect({ status: entry.status, progress: entry.progress.value }).toEqual(kept);
      expect(await api.legacyRepeats(entry)).toBe(3);
    }
    const before = await eventIds(api, [parent, season]);

    await page.goto(detailPath(parent));
    await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) }).click();
    const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
    await dialog.getByRole("spinbutton", { name: ko.tracking.form.score }).fill("9");
    const saved = savedResponse(page, "PATCH");
    await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    // The work's dialog edits the series; its season keeps its own score and changes nothing.
    for (const [original, saved, score, kinds] of [
      [parent, await api.entry(works.series), 9, ["score_changed"]],
      [season, await api.entry(works.series, { season: 1 }), null, []],
    ] as const) {
      expect({ status: saved.status, progress: saved.progress.value, score: saved.score }).toEqual({ ...kept, score });
      expect(await api.legacyRepeats(saved)).toBe(3);
      expect(await newEventKinds(api, [original], before)).toEqual(kinds);
    }
  });
});

test.describe("adding a playthrough", () => {
  test("a book's new playthrough becomes the one the detail and library show", async ({ page, api }) => {
    await api.keepPlaythroughs(works.reread, 2);
    const latest = await api.entry(works.reread);
    await page.goto(detailPath(latest));

    await page.getByRole("button", { name: ko.detail.records.add }).click();
    const dialog = page.getByRole("dialog", { name: ko.detail.records.add });
    await expect(dialog.getByRole("spinbutton", { name: ko.tracking.form.playthrough })).toHaveValue("3");
    await dialog.getByRole("combobox", { name: ko.tracking.form.status }).selectOption({ label: ko.media.statuses.planned });
    const saved = savedResponse(page, "POST");
    await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "독서 기록" }).getByText(ko.media.statuses.planned + " · " + ko.common.librarySelectors.playthrough.read.replace("{playthrough}", "3"))).toBeVisible();
    await expect(page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.readingRecords) })).toHaveText(ko.media.statuses.planned);
    // The library lists a work once, by its latest playthrough.
    await page.getByRole("navigation", { name: ko.app.nav.library }).getByRole("button", { name: new RegExp(`^${ko.media.categories.book} \\d+$`) }).click();
    const library = page.getByRole("main");
    await expect(library.getByRole("heading", { name: ko.media.categories.book, level: 1 })).toBeVisible();
    await expect(library.getByRole("button", { name: new RegExp(`^${works.reread}`) })).toHaveCount(1);
    await expect(library.getByRole("heading", { name: ko.media.statuses.planned, level: 2 })).toBeVisible();
  });

  test("a TV work records a season chosen from its detail screen", async ({ page, api }) => {
    await api.keepPlaythroughs(works.seasons, 1);
    const entry = await api.entry(works.seasons);
    await page.goto(detailPath(entry));

    await page.getByRole("button", { name: ko.detail.records.add }).click();
    const dialog = page.getByRole("dialog", { name: ko.detail.records.add });
    await dialog.getByRole("combobox", { name: ko.tracking.form.season }).selectOption({ label: ko.media.seasons.number.replace("{number}", String("2")) });
    await expect(dialog.getByRole("spinbutton", { name: ko.tracking.form.totalProgress })).toHaveValue("10");
    await dialog.getByRole("combobox", { name: ko.tracking.form.status }).selectOption({ label: ko.media.statuses.inProgress });
    const saved = savedResponse(page, "POST");
    await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "시즌" }).getByRole("button", { name: /^시즌 2: 진행 중/ })).toBeVisible();
  });

  test("a TV season records another playthrough from its own screen", async ({ page, api }) => {
    await api.keepPlaythroughs(works.seasons, 1);
    const entry = await api.entry(works.seasons);
    await page.goto(seasonPath(entry, 1));
    await expect(page.getByRole("heading", { name: works.seasons, level: 1 })).toBeVisible();

    await page.getByRole("button", { name: ko.detail.records.add }).click();
    const dialog = page.getByRole("dialog", { name: ko.detail.records.add });
    await expect(dialog.getByRole("spinbutton", { name: ko.tracking.form.playthrough })).toHaveValue("2");
    await dialog.getByRole("combobox", { name: ko.tracking.form.status }).selectOption({ label: ko.media.statuses.planned });
    const saved = savedResponse(page, "POST");
    await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "시청 기록" }).getByText(ko.media.statuses.planned + " · " + ko.common.librarySelectors.playthrough.watch.replace("{playthrough}", "2"))).toBeVisible();
    expect((await api.entry(works.seasons, { season: 1 })).scope.playthrough).toBe(2);
  });
});

test("deleting a TV season playthrough leaves the series and the earlier one on every screen", async ({ page, api }) => {
  await api.keepPlaythroughs(works.deletable, 1);
  const added = await api.addSeasonPlaythrough(works.deletable, 1);
  expect(added.scope.playthrough).toBe(2);

  // Load the work's detail first, so a stale cache would still show the deleted playthrough's season.
  await page.goto(detailPath(added));
  const seasons = page.getByRole("region", { name: "시즌" });
  await expect(seasons.getByRole("button", { name: "시즌 1: 계획됨" })).toBeVisible();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });
  await seasons.getByRole("button", { name: "시즌 1: 계획됨" }).click();
  await expect(page.getByRole("heading", { name: works.deletable, level: 1 })).toBeVisible();

  await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) }).click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("button", { name: ko.tracking.edit.delete }).click();
  const deleted = page.waitForResponse((response) => response.request().method() === "DELETE");
  await page.getByRole("alertdialog").getByRole("button", { name: /삭제/ }).click();
  expect((await deleted).status()).toBe(200);

  const left = await api.entries(works.deletable);
  expect(left.map((entry) => `${entry.scope.season_number === null ? "work" : `season ${entry.scope.season_number}`} #${entry.scope.playthrough}`).sort())
    .toEqual(["season 1 #1", "work #1"]);
  await page.goBack();
  await expect(seasons.getByRole("button", { name: /^시즌 1: .*에피소드 1 \/ 8$/ })).toBeVisible();
  await expect(seasons.getByRole("button", { name: "시즌 1: 계획됨" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});

test("changing a record's category moves the work to that tab of the library already loaded", async ({ page, api }) => {
  const entry = await api.resetCategory(await api.entry(works.reading), null);
  expect(entry.item.classification.effective).toBe("book");
  const tab = (name: string) => page.getByRole("navigation", { name: ko.app.nav.library }).getByRole("button", { name: new RegExp(`^${name} \\d+$`) });
  const listed = page.getByRole("main").getByRole("button", { name: new RegExp(`^${works.reading}`) });

  await page.goto("/");
  await tab("도서").click();
  await expect(listed).toBeVisible();
  await listed.click();
  await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.readingRecords) }).click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("combobox", { name: ko.detail.metadata.category }).selectOption({ label: ko.media.categories.manga });
  // The category is the work's, so it goes to the work's address and the unchanged record is not sent again.
  const recordSaves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/api/media/trackings/")) recordSaves.push(request.url());
  });
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/media/items/${entry.item.id}`);
  await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
  expect((await saved).request().postDataJSON()).toEqual({ library_category_override: "manga" });
  await expect(dialog).toBeHidden();
  expect(recordSaves).toEqual([]);

  await tab("만화").click();
  await expect(page.getByRole("heading", { name: ko.media.categories.manga, level: 1 })).toBeVisible();
  await expect(listed).toBeVisible();
  await tab("도서").click();
  await expect(page.getByRole("heading", { name: ko.media.categories.book, level: 1 })).toBeVisible();
  await expect(listed).toHaveCount(0);
});

test("changing a record and its category saves both in one record request", async ({ page, api }) => {
  await api.resetCategory(await api.entry(works.reading), null);
  const entry = await api.resetEntry(await api.entry(works.reading), { score: null });
  const workSaves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/api/media/items/")) workSaves.push(request.url());
  });

  await page.goto(detailPath(entry));
  await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.readingRecords) }).click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("combobox", { name: ko.detail.metadata.category }).selectOption({ label: ko.media.categories.manga });
  await dialog.getByRole("spinbutton", { name: ko.tracking.form.score }).fill("7");
  const saved = savedResponse(page, "PATCH");
  await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
  // The record and the work's category are stored together, so one cannot be saved without the other.
  expect((await saved).request().postDataJSON()).toMatchObject({ score: 7, library_category_override: "manga" });
  await expect(dialog).toBeHidden();
  expect(workSaves).toEqual([]);

  const after = await api.entry(works.reading);
  expect({ score: after.score, category: after.item.classification.effective }).toEqual({ score: 7, category: "manga" });
});
