import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { works } from "./data";
import { detailPath } from "./api";
import { ko } from "../../frontend/src/i18n/ko";

// The detail's score card opens ten stars. A click only chooses a score and the check saves it, so trying a
// few scores leaves one score change in the history, which Replay counts.

/** Chooses `score` by clicking at the end of its half star, as a pointer on the real layout does. */
async function choose(stars: Locator, score: number) {
  const box = await stars.boundingBox();
  if (!box) throw new Error("The stars are not on screen");
  await stars.click({ position: { x: box.width * score / 10 - 1, y: box.height / 2 } });
  await expect(stars).toHaveAttribute("aria-valuetext", ko.detail.rating.value.replace("{score}", String(score.toFixed(1))));
}

function scoreCard(page: Page) {
  const card = page.getByRole("button", { name: new RegExp("^" + ko.detail.rating.personal) });
  return {
    card,
    // The animated number reads digit by digit, as "6 . 0 / 10".
    shows: (score: string) => expect(card).toHaveAccessibleName(new RegExp(`^${ko.detail.rating.personal} ${[...score].map((char) => char === "." ? "\\." : char).join("\\s*")}\\s*/ 10$`)),
    open: async () => {
      await card.click();
      const stars = page.getByRole("dialog", { name: ko.detail.rating.choose }).getByRole("slider", { name: ko.detail.rating.personal });
      await expect(stars).toBeFocused();
      return stars;
    }
  };
}

test("the stars save only the chosen score, once, and leaving them saves nothing", { tag: "@mobile" }, async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "completed", score: 6 });
  const before = new Set((await api.events(entry)).map((event) => event.id));
  const saves: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/api/media/trackings/")) saves.push(request.postDataJSON());
  });
  await page.goto(detailPath(entry));
  const { card, shows, open } = scoreCard(page);
  await shows("6.0");

  let stars = await open();
  // On a phone the stars take the width of the score row; either way none of them is off screen.
  const box = await page.getByRole("dialog", { name: ko.detail.rating.choose }).boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
  await choose(stars, 3);
  await shows("3.0");
  await page.keyboard.press("Escape");
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await expect(card).toBeFocused();
  await shows("6.0");

  stars = await open();
  await choose(stars, 3);
  await page.getByRole("heading", { name: works.editable, level: 1 }).click();
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await shows("6.0");
  expect(saves).toEqual([]);

  stars = await open();
  await choose(stars, 3);
  await choose(stars, 8.5);
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/media/trackings/${entry.id}`);
  await page.getByRole("button", { name: ko.detail.rating.save }).click();
  expect((await saved).status()).toBe(200);
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await shows("8.5");

  expect(saves).toEqual([{ score: 8.5 }]);
  const after = await api.entry(works.editable);
  expect({ status: after.status, score: after.score }).toEqual({ status: "completed", score: 8.5 });
  expect((await api.events(entry)).filter((event) => !before.has(event.id)).map((event) => event.kind)).toEqual(["score_changed"]);
});

test("a score from the stars reaches the stats and timeline already loaded, and deleting its activity takes it off the timeline", async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "completed", score: null });
  const menu = page.getByRole("navigation", { name: ko.app.nav.utility });
  const ranked = page.getByRole("region", { name: ko.stats.ranking.title }).getByRole("listitem").filter({ hasText: works.editable });
  const added = page.getByRole("button", { name: ko.timeline.action.openDetail.replace("{title}", works.editable).replace("{action}", ko.tracking.event.scoreAdded.replace("{to}", "4.5")) });
  const openDetail = async () => {
    await page.getByRole("navigation", { name: ko.app.nav.library }).getByRole("button", { name: new RegExp(`^${ko.media.categories.movie} \\d+$`) }).click();
    await page.getByRole("main").getByRole("button", { name: works.editable }).click();
    await expect(page.getByRole("heading", { name: works.editable, level: 1 })).toBeVisible();
  };

  // Both screens are loaded first and stay fresh (30 seconds), so only the save's invalidation can update them.
  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: ko.stats.ranking.title })).toBeVisible();
  await expect(ranked).toHaveCount(0);
  await menu.getByRole("button", { name: ko.app.nav.timeline }).click();
  // The reset above removed a score or found none, so the timeline already has today's activity.
  await expect(page.getByRole("region", { name: / 활동$/ }).first()).toBeVisible();
  // An earlier try of this test may have left the same activity behind.
  const earlier = await added.count();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await openDetail();
  const stars = await scoreCard(page).open();
  await choose(stars, 4.5);
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/media/trackings/${entry.id}`);
  await page.getByRole("button", { name: ko.detail.rating.save }).click();
  expect((await saved).status()).toBe(200);

  await menu.getByRole("button", { name: ko.app.nav.stats }).click();
  await expect(ranked.getByLabel(ko.common.librarySelectors.score.replace("{value}", String("4.5")))).toBeVisible();
  await menu.getByRole("button", { name: ko.app.nav.timeline }).click();
  await expect(added).toHaveCount(earlier + 1);

  await openDetail();
  await page.getByRole("button", { name: ko.detail.records.activity }).click();
  const history = page.getByRole("dialog", { name: ko.tracking.activity.title });
  await history.getByRole("button", { name: ko.tracking.activity.deleteLabel.replace("{activity}", ko.tracking.event.scoreAdded.replace("{to}", "4.5")) }).first().click();
  const deleted = page.waitForResponse((response) => response.request().method() === "DELETE");
  await page.getByRole("alertdialog", { name: ko.tracking.activity.delete }).getByRole("button", { name: ko.tracking.activity.delete }).click();
  expect((await deleted).status()).toBe(200);
  await history.getByRole("button", { name: ko.common.dialogFrame.close }).click();
  await expect(history).toBeHidden();

  await menu.getByRole("button", { name: ko.app.nav.timeline }).click();
  await expect(added).toHaveCount(earlier);
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});
