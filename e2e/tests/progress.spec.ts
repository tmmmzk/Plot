import { ko } from "../../frontend/src/i18n/ko";
import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { detailPath } from "./api";
import { works } from "./data";

// The home cards' quick +/- buttons move progress by one unit, and that unit differs by kind: pages
// for a book, hours (with decimals) for a game, and episodes of the active season for a TV work.

function quickButtons(page: Page, title: string) {
  // A card in progress also shows under the recently updated section; use the in-progress one.
  const group = page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("group", { name: `${title} 진행량 빠른 변경` });
  return {
    more: group.getByRole("button", { name: `${title} 진행량 1 증가` }),
    less: group.getByRole("button", { name: `${title} 진행량 1 감소` })
  };
}

async function press(page: Page, button: ReturnType<typeof quickButtons>["more"]) {
  const adjusted = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/progress"));
  await button.click();
  expect((await adjusted).status()).toBe(200);
}

test("a book's quick + stops at its last page, and the detail screen shows the result", async ({ page, api }) => {
  await api.resetEntry(await api.entry(works.reading), { status: "in_progress", progress: { value: 543 } });
  await page.goto("/");
  const { more } = quickButtons(page, works.reading);

  await press(page, more);
  expect((await api.entry(works.reading)).progress.value).toBe(544);
  await expect(more).toBeDisabled();

  await page.getByRole("button", { name: new RegExp(`^${works.reading}: 페이지 544 / 544`) }).first().click();
  await expect(page.getByRole("heading", { name: works.reading, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "독서 기록" }).getByText(/페이지 544 \/ 544/)).toBeVisible();
});

test("a game's quick +/- moves played hours by one and keeps the half hour", async ({ page, api }) => {
  await api.resetEntry(await api.entry(works.game), { status: "in_progress", progress: { value: 12.5 } });
  await page.goto("/");
  const { more, less } = quickButtons(page, works.game);

  const card = (hours: string) => page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("button", { name: `${works.game}: ${hours}시간` });
  await expect(card("12.5")).toBeVisible();

  await press(page, more);
  expect((await api.entry(works.game)).progress.value).toBe(13.5);
  await expect(card("13.5")).toBeVisible();
  // With no total there is nothing to stop at.
  await expect(more).toBeEnabled();
  await press(page, less);
  expect((await api.entry(works.game)).progress.value).toBe(12.5);
  await expect(card("12.5")).toBeVisible();
});

test("a TV work's quick + records the next episode of its active season", async ({ page, api }) => {
  await api.keepPlaythroughs(works.series, 1);
  await api.resetEntry(await api.entry(works.series, { season: 1 }), { status: "in_progress", progress: { value: 2 } });
  await page.goto("/");

  await press(page, quickButtons(page, `${works.series} 시즌 1`).more);
  expect((await api.entry(works.series, { season: 1 })).progress.value).toBe(3);
  expect((await api.entry(works.series)).progress.value).toBe(3);

  // The card, opened inside the app, leads to the season the + moved.
  await page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("button", { name: new RegExp(`^${works.series}: 시즌 1`) }).click();
  await expect(page.getByRole("button", { name: new RegExp("^" + ko.detail.season.selection.replace("{label}", "").trimEnd()) })).toHaveText(ko.media.seasons.number.replace("{number}", String("1")));
});

test("watching a finished TV season again, the quick + moves that season", async ({ page, api }) => {
  await api.keepPlaythroughs(works.series, 1);
  await api.resetEntry(await api.entry(works.series, { season: 1 }), { status: "completed", progress: { value: 5 } });
  await api.addSeasonPlaythrough(works.series, 1);
  await api.resetEntry(await api.entry(works.series, { season: 1 }), { status: "in_progress", progress: { value: 2 } });
  await api.resetEntry(await api.entry(works.series), { status: "in_progress" });
  await page.goto("/");

  const { more } = quickButtons(page, `${works.series} 시즌 1`);
  const group = page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("group", { name: `${works.series} 시즌 1 진행량 빠른 변경` });
  await expect(page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("button", { name: new RegExp(`^${works.series}: 시즌 1`) })).toBeVisible();
  await expect(group).toContainText("에피소드");
  await press(page, more);

  const again = await api.entry(works.series, { season: 1 });
  expect([again.scope.playthrough, again.progress.value]).toEqual([2, 3]);
  expect((await api.entry(works.series, { season: 1, playthrough: 1 })).progress.value).toBe(5);
  await api.keepPlaythroughs(works.series, 1);
});

test("completing a book fills its last page and finish date", async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.reading), { status: "in_progress", progress: { value: 120 }, dates: { finished: null } });
  expect(entry.dates.finished).toBeNull();
  await page.goto(detailPath(entry));

  await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.readingRecords) }).click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("combobox", { name: ko.tracking.form.status }).selectOption({ label: ko.media.statuses.completed });
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/media/trackings/${entry.id}`));
  await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
  expect((await saved).status()).toBe(200);
  await expect(dialog).toBeHidden();

  const completed = await api.entry(works.reading);
  expect({ status: completed.status, progress: completed.progress.value }).toEqual({ status: "completed", progress: 544 });
  // The date itself depends on the server's clock, so only that it was filled is checked.
  expect(completed.dates.finished).not.toBeNull();
  await expect(page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.readingRecords) })).toHaveText(ko.media.statuses.completed);
});
