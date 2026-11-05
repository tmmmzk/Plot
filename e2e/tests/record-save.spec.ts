import { expect, test } from "./fixtures";
import { works } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

test("a saved record shows on the detail and library screens that were already loaded", async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "planned", score: null });

  // Load both screens first, so their data is cached and still fresh (30 seconds) when the record
  // changes. Opening them only after saving would pass even if the cache were never invalidated.
  await page.goto("/movie");
  const library = page.getByRole("main");
  await expect(library.getByRole("heading", { name: ko.media.statuses.planned, level: 2 })).toBeVisible();
  await library.getByRole("button", { name: entry.item.title }).click();
  await expect(page.getByRole("heading", { name: entry.item.title, level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) })).toHaveText(ko.media.statuses.planned);
  // A reload would refill every cache and hide the bug this test is for, so mark the document.
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) }).click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("combobox", { name: ko.tracking.form.status }).selectOption({ label: ko.media.statuses.completed });
  await dialog.getByRole("spinbutton", { name: ko.tracking.form.score }).fill("9");
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && response.url().endsWith(`/api/media/trackings/${entry.id}`));
  await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
  // The server took it, so the screens below are not showing an optimistic guess.
  expect((await saved).status()).toBe(200);
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) })).toHaveText(ko.media.statuses.completed);
  await expect(page.getByRole("button", { name: new RegExp(`^${ko.detail.rating.personal} 9`) })).toBeVisible();

  await page.getByRole("navigation", { name: ko.app.nav.library }).getByRole("button", { name: new RegExp(`^${ko.media.categories.movie} \\d+$`) }).click();
  await expect(library.getByRole("heading", { name: ko.media.statuses.completed, level: 2 })).toBeVisible();
  await expect(library.getByRole("heading", { name: ko.media.statuses.planned, level: 2 })).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});
