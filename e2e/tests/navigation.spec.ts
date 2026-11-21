import { expect, test } from "./fixtures";
import { detailPath } from "./api";
import { works } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

test("typing an address opens that screen, including ones only the app knows", { tag: "@mobile" }, async ({ page, api }) => {
  const entry = await api.entry(works.editable);
  const screens: Array<[string, string]> = [
    [detailPath(entry), entry.item.title],
    ["/lists", "리스트"],
    ["/settings/account", ko.settings.screen.title],
    ["/movie", "영화"]
  ];
  for (const [path, heading] of screens) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  }
});

test("back and forward move between screens opened inside the app", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "홈", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: works.editable }).first().click();
  await expect(page.getByRole("heading", { name: works.editable, level: 1 })).toBeVisible();
  await page.getByRole("navigation", { name: ko.app.nav.utility }).getByRole("button", { name: ko.app.nav.lists }).click();
  await expect(page.getByRole("heading", { name: "리스트", level: 1 })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { name: works.editable, level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "홈", level: 1 })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: works.editable, level: 1 })).toBeVisible();
});
